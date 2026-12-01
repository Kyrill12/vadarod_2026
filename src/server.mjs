import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BankError, openBank } from './bank.mjs';
import { createConfirmations } from './confirmations.mjs';
import { createPlanStore, findRecurring, plannedFor } from './recurring.mjs';
import { addDays, createAutopay } from './autopay.mjs';
import { analyticsAgent, financeAgent, orchestratorAgent } from './agents.mjs';
import { listReminders, notificationPayload } from './reminders.mjs';
import { pushSubscription, startPushReminders } from './push-reminders.mjs';
import { transcribe, voiceKey } from './voice.mjs';

const port = Number(process.env.PORT || 4173);
// Opt-in for the mobile app: a phone on the same Wi-Fi reaches the server by the computer's IP address.
const lan = process.env.FINPILOT_LAN === '1';
const localHosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
// An IP literal cannot be a rebinding domain, so LAN mode accepts only those besides localhost.
const lanHost = new RegExp(`^\\d{1,3}(?:\\.\\d{1,3}){3}:${port}$`);
const allowedHost = (host) => localHosts.has(host) || (lan && lanHost.test(host ?? ''));
// Expo's web preview serves the mobile app from its own dev server on this computer.
const mobileWebOrigins = new Set(['http://localhost:8081', 'http://127.0.0.1:8081']);
const bank = openBank();
// Bound phones live next to the bank database, so a fresh database also starts with no trusted devices.
const localFile = (name) => process.env.FINPILOT_DB
    ? join(dirname(resolve(process.env.FINPILOT_DB)), name)
    : fileURLToPath(new URL(`../.local/${name}`, import.meta.url));
const confirmations = createConfirmations(localFile('devices.json'));
const plans = createPlanStore(localFile('planned.json'));
const autopay = createAutopay(localFile('autopay.json'), bank);
autopay.runDue();
const isDate = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
// Orders approved in advance show as scheduled until their date.
const withSchedule = (data) => {
    const scheduled = autopay.scheduledOrders(data.accountId);
    return data.orders.map((order) => scheduled.has(order.id) ? { ...order, status: 'scheduled', scheduled_date: scheduled.get(order.id) } : order);
};
const sendReminders = startPushReminders(bank);
const assets = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/styles.css', ['styles.css', 'text/css; charset=utf-8']],
    ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
    ['/money.js', ['money.js', 'text/javascript; charset=utf-8']],
    ['/calendar.js', ['calendar.js', 'text/javascript; charset=utf-8']],
    ['/reminders.js', ['reminders.js', 'text/javascript; charset=utf-8']],
    ['/notification-worker.js', ['notification-worker.js', 'text/javascript; charset=utf-8']],
]);
const headers = {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'self'; frame-ancestors 'self'; base-uri 'none'; form-action 'self'",
};

function send(response, status, value, contentType = 'application/json; charset=utf-8') {
    response.writeHead(status, { ...headers, 'Content-Type': contentType });
    response.end(contentType.startsWith('application/json') ? JSON.stringify(value) : value);
}

async function input(request) {
    if (!/^application\/json(?:\s*;|$)/i.test(request.headers['content-type'] ?? '')) {
        throw new BankError('Ожидается JSON.', 415);
    }
    const chunks = [];
    let size = 0;
    // Keep the socket open so the caller can receive the 413 response.
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        size += chunk.length;
        if (size > 8192) throw new BankError('Запрос слишком длинный.', 413);
        chunks.push(chunk);
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString('utf8'));
    } catch {
        throw new BankError('Некорректный JSON.');
    }
}

const server = createServer(async (request, response) => {
    try {
        const { host, origin } = request.headers;
        const mobileWeb = mobileWebOrigins.has(origin);
        if (mobileWeb) response.setHeader('Access-Control-Allow-Origin', origin);
        response.setHeader('Vary', 'Origin');
        if (!allowedHost(host)) throw new BankError('Адрес не поддерживается.', 400);
        const url = new URL(request.url, `http://${host}`);
        const { pathname } = url;
        if (pathname === '/api/voice/status' || pathname === '/api/voice/transcribe') {
            response.once('finish', () => console.log(`[Voice] ${request.method} ${pathname}: HTTP ${response.statusCode}`));
        }
        if (request.method === 'OPTIONS' && mobileWeb) {
            response.writeHead(204, { ...headers, 'Access-Control-Allow-Methods': 'GET, POST',
                'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
            response.end();
            return;
        }
        if (request.method === 'POST' && origin && origin !== `http://${host}` && !mobileWeb) {
            throw new BankError('Запрос должен быть отправлен из приложения.', 403);
        }
        if (request.method === 'GET' && assets.has(pathname)) {
            const [file, type] = assets.get(pathname);
            send(response, 200, await readFile(new URL(`../public/${file}`, import.meta.url)), type);
        } else if (request.method === 'GET' && pathname === '/api/reminders') {
            send(response, 200, { publicKey: bank.push.keys.publicKey,
                events: listReminders(bank).map((event) => ({ ...event, notification: notificationPayload(event) })) });
        } else if (request.method === 'POST' && pathname === '/api/reminders/subscribe') {
            const subscription = pushSubscription(await input(request));
            if (!subscription) throw new BankError('Этот браузер не поддерживает фоновую подписку.');
            bank.push.add(subscription);
            send(response, 200, { enabled: true });
            sendReminders();
        } else if (request.method === 'POST' && pathname === '/api/reminders/unsubscribe') {
            const { endpoint } = await input(request) ?? {};
            if (typeof endpoint !== 'string') throw new BankError('Подписка не указана.');
            bank.push.remove(endpoint);
            send(response, 200, { enabled: false });
        } else if (request.method === 'GET' && pathname === '/api/dashboard') {
            const data = financeAgent.snapshot(bank, url.searchParams.get('account') || 'acc_main');
            send(response, 200, { ...data, orders: withSchedule(data), summary: analyticsAgent.summary(data),
                planned: plannedFor(data, plans.list(data.accountId)) });
        } else if (request.method === 'GET' && pathname === '/api/autopay') {
            const data = financeAgent.snapshot(bank, url.searchParams.get('account') || 'acc_main');
            send(response, 200, autopay.list(data, plans.list(data.accountId)));
        } else if (request.method === 'POST' && pathname === '/api/autopay/prepare') {
            const { accountId, itemId } = await input(request) ?? {};
            if (typeof accountId !== 'string' || typeof itemId !== 'string') throw new BankError('Не указан платёж.');
            const data = financeAgent.snapshot(bank, accountId);
            send(response, 200, autopay.prepare(data, plans.list(accountId), itemId));
        } else if (request.method === 'POST' && pathname === '/api/autopay/cancel') {
            const { accountId, itemId } = await input(request) ?? {};
            if (typeof accountId !== 'string' || typeof itemId !== 'string') throw new BankError('Не указан платёж.');
            send(response, 200, autopay.cancel(accountId, itemId));
        } else if (request.method === 'POST' && pathname === '/api/clock') {
            // Demo clock: move the business date forward and run the autopayments that fall due.
            const { days } = await input(request) ?? {};
            if (!Number.isInteger(days) || days < 1 || days > 31) throw new BankError('Перевести дату можно на 1–31 день.');
            const date = bank.setBusinessDate(addDays(bank.company.business_date, days));
            send(response, 200, { date, done: autopay.runDue() });
        } else if (request.method === 'GET' && pathname === '/api/recurring') {
            const data = financeAgent.snapshot(bank, url.searchParams.get('account') || 'acc_main');
            send(response, 200, { ...findRecurring(data), planned: plannedFor(data, plans.list(data.accountId)) });
        } else if (request.method === 'POST' && /^\/api\/recurring\/(plan|unplan)$/.test(pathname)) {
            const { accountId, key, date, amountMinor } = await input(request) ?? {};
            if (typeof accountId !== 'string') throw new BankError('Не указан счёт.');
            const data = financeAgent.snapshot(bank, accountId);
            // Only a payment the server itself found in the statement can be planned.
            const suggestion = findRecurring(data).suggestions.find((entry) => entry.key === key);
            if (!suggestion) throw new BankError('Такой регулярный платёж не найден в выписке.', 404);
            const list = pathname.endsWith('/plan') ? plans.add(accountId, suggestion, { date, amountMinor })
                : plans.remove(accountId, key, suggestion.month);
            send(response, 200, { planned: plannedFor(data, list) });
        } else if (request.method === 'GET' && pathname === '/api/voice/status') {
            voiceKey();
            send(response, 200, { enabled: true });
        } else if (request.method === 'POST' && pathname === '/api/voice/transcribe') {
            send(response, 200, await transcribe(request));
        } else if (request.method === 'POST' && pathname === '/api/chat') {
            const { message, accountId } = await input(request) ?? {};
            if (typeof message !== 'string' || !message.trim() || message.length > 800 || typeof accountId !== 'string') {
                throw new BankError('Введите сообщение длиной до 800 символов и выберите счёт.');
            }
            send(response, 200, await orchestratorAgent.answer(bank, accountId, message.trim()));
        } else if (request.method === 'POST' && /^\/api\/orders\/[a-z0-9_-]+\/cancel$/i.test(pathname)) {
            send(response, 200, bank.cancel(pathname.split('/')[3]));
        } else if (request.method === 'POST' && /^\/api\/orders\/[a-z0-9_-]+\/(confirm|approve|sms|challenge)$/i.test(pathname)) {
            const [, , , id, action] = pathname.split('/');
            const body = await input(request) ?? {};
            if (typeof body.accountId !== 'string') throw new BankError('Не указан счёт поручения.');
            if (body.executeOn != null && !isDate(body.executeOn)) throw new BankError('Некорректная дата исполнения.');
            const executeOn = body.executeOn ?? null;
            const data = financeAgent.snapshot(bank, body.accountId);
            const order = data.orders.find((entry) => entry.id === id);
            if (!order) throw new BankError('Платёжное поручение не найдено.', 404);
            const scheduledOn = autopay.scheduledOrders(body.accountId).get(id);
            if (scheduledOn) throw new BankError(`Платёж уже запланирован на ${scheduledOn}. Отмените автоплатёж, чтобы изменить его.`, 409);
            if (action === 'sms') send(response, 200, confirmations.sms(order, executeOn));
            else if (action === 'challenge') send(response, 200, confirmations.challenge(order, executeOn));
            else if (action === 'approve') {
                // An autopayment is approved now, with the same SMS code or signature, for its date.
                if (!executeOn || typeof body.itemId !== 'string') throw new BankError('Не указан платёж и дата исполнения.');
                confirmations.check(order, body, executeOn);
                send(response, 200, autopay.approve(data, plans.list(body.accountId), body.itemId, order, executeOn));
            } else {
                // Money moves only with an SMS code or a signature from a bound device.
                confirmations.check(order, body);
                send(response, 200, bank.confirm(id));
            }
        } else if (request.method === 'POST' && pathname === '/api/devices/register') {
            send(response, 200, confirmations.registerDevice(await input(request) ?? {}));
        } else if (request.method === 'POST' && pathname === '/api/devices/verify') {
            send(response, 200, confirmations.verifyDevice(await input(request) ?? {}));
        } else if (request.method === 'GET' && /^\/api\/devices\/[a-z0-9-]+$/i.test(pathname)) {
            send(response, 200, confirmations.deviceStatus(pathname.split('/')[3]));
        } else if (request.method === 'GET' && pathname === '/favicon.ico') {
            send(response, 204, '', 'image/x-icon');
        } else {
            send(response, 404, { error: 'Страница не найдена.' });
        }
    } catch (error) {
        if (!(error instanceof BankError)) console.error(error);
        send(response, error.status ?? 500, { error: error.status ? error.message : 'Не удалось выполнить запрос.', ...(error instanceof BankError && error.code && { code: error.code }) });
    }
});

server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
    console.log(`ФинПилот · Local: http://127.0.0.1:${port}`);
    if (!lan) return;
    for (const address of Object.values(networkInterfaces()).flat()) {
        if (address.family === 'IPv4' && !address.internal) console.log(`ФинПилот · Network: http://${address.address}:${port}`);
    }
});
