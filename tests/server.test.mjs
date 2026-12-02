// The server end to end with a stand-in for api.telegram.org: payment codes, the Telegram bot, masking and /api/v1.
// The bank is a fresh copy of banking-fixtures in a temp folder; nothing touches .local.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { hideAccount, hideName, hideRef, maskText } from '../src/mask.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Records what the bot sends and lets the test press buttons and send messages.
const updates = [];
const sent = [];
let waiters = [];
const telegram = createServer(async (request, response) => {
    let text = '';
    for await (const chunk of request) text += chunk;
    const body = text ? JSON.parse(text) : {};
    const reply = (value) => response.end(JSON.stringify(value));
    if (!request.url.startsWith('/bottest-token/')) return reply({ ok: false, description: 'Unauthorized' });
    const method = request.url.split('/').pop();
    if (method === 'getMe') return reply({ ok: true, result: { id: 1, is_bot: true, username: 'finpilot_test_bot' } });
    if (method === 'getUpdates') {
        const ready = () => updates.filter((update) => update.update_id >= (body.offset ?? 0));
        if (!ready().length) await new Promise((resolve) => { waiters.push(resolve); setTimeout(resolve, 500); });
        return reply({ ok: true, result: ready() });
    }
    sent.push({ method, ...body });
    return reply({ ok: true, result: method === 'sendMessage' ? { message_id: sent.length, chat: { id: body.chat_id } } : true });
});
function push(update) {
    updates.push({ update_id: updates.length + 1, ...update });
    waiters.splice(0).forEach((resolve) => resolve());
}
const press = (data) => push({ callback_query: { id: `cb${updates.length}`, from: { id: 111 }, message: { message_id: 0, chat: { id: 111 } }, data } });
async function waitFor(check, what) {
    for (let tries = 0; tries < 60; tries += 1) {
        const found = await check();
        if (found) return found;
        await sleep(250);
    }
    throw new Error(`Не дождался: ${what}`);
}

let server;
let base;
async function call(method, path, body, headers = {}) {
    const response = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...headers },
        body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: response.status, body: await response.json().catch(() => null) };
}
const draft = async (message) => (await call('POST', '/api/chat', { message, accountId: 'acc_main' })).body.order;
const status = async (id) => (await call('GET', '/api/dashboard?account=acc_main')).body.orders.find((order) => order.id === id)?.status;
const codeFromBot = () => sent.filter((entry) => /Код подтверждения/.test(entry.text ?? '')).at(-1)?.text.match(/<tg-spoiler>(\d{6})<\/tg-spoiler>/)?.[1];

before(async () => {
    await new Promise((resolve) => telegram.listen(0, '127.0.0.1', resolve));
    const folder = mkdtempSync(join(tmpdir(), 'finpilot-server-'));
    copyFileSync(join(root, 'banking-fixtures', 'banking.sqlite'), join(folder, 'banking.sqlite'));
    const port = 4300 + Math.floor(Math.random() * 500);
    base = `http://127.0.0.1:${port}`;
    const env = { ...process.env, PORT: String(port), FINPILOT_DB: join(folder, 'banking.sqlite'), FINPILOT_PLAN: join(folder, 'plan.json'),
        FINPILOT_TELEGRAM_TOKEN: 'test-token', FINPILOT_TELEGRAM_API: `http://127.0.0.1:${telegram.address().port}`,
        FINPILOT_LLM_URL: 'http://127.0.0.1:1', FINPILOT_STT_URL: 'http://127.0.0.1:1' };
    for (const name of ['AIAI_API_KEY', 'OPENAI_API_KEY', 'FINPILOT_LAN', 'FINPILOT_PUBLIC_ORIGIN', 'FINPILOT_API_TOKEN', 'FINPILOT_ACCESS_TOKEN', 'FINPILOT_SMS_PREVIEW']) delete env[name];
    server = spawn(process.execPath, [join(root, 'src', 'server.mjs')], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    let log = '';
    server.stdout.on('data', (chunk) => { log += chunk; });
    await waitFor(() => /Бот @finpilot_test_bot подключён/.test(log), 'запуск сервера и бота');
    // Link the chat the way the app does: a one-time deep link, then /start in Telegram.
    const { link } = (await call('POST', '/api/telegram/link')).body;
    push({ message: { message_id: 1, chat: { id: 111, type: 'private' }, from: { id: 111 }, text: `/start ${link.split('start=')[1]}` } });
    await waitFor(() => sent.some((entry) => /Чат привязан/.test(entry.text ?? '')), 'привязка чата');
});
after(() => {
    server?.kill();
    telegram.close();
});

test('masking hides names, requisites and amounts in free text', () => {
    assert.equal(hideName('Демо Транс'), 'Де*** Тр***');
    assert.equal(hideRef('TR-140'), '•••40');
    assert.equal(hideAccount({ number: 'BY13FINP30121054983909034915' }), 'счёт ••4915');
    const { text } = maskText('Оплати Демо Трансу 18 600 BYN по TR-140 на BY13FINP30121054983909034915', ['Демо Транс']);
    assert.doesNotMatch(text, /Демо|18 600|TR-140|BY13/u);
    assert.equal(maskText('Оплати Демо-Трансу', ['Демо Транс']).text, 'Оплати [КОНТРАГЕНТ]');
});

test('the server root points to the mobile app and plan prices are available through the API', async () => {
    const response = await fetch(base + '/');
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/html/u);
    assert.match(await response.text(), /Expo Go/u);
    const { status, body } = await call('GET', '/api/plan');
    assert.equal(status, 200);
    assert.deepEqual(body.plans.map(({ price_minor }) => price_minor), [null, 2400, 4200, 6500]);
});

test('a draft reaches Telegram masked, and a code from the bot pays it only in the app', async () => {
    const order = await draft('Оплати TR-140');
    const card = await waitFor(() => sent.find((entry) => entry.reply_markup?.inline_keyboard?.flat().some((button) => button.callback_data === `cd:${order.id}`)), 'карточка платежа');
    assert.match(card.text, /Де\*\*\* Тр\*\*\*/u);
    assert.doesNotMatch(card.text, /Демо Транс|TR-140|BY13FINP/u);

    press(`cd:${order.id}`);
    const code = await waitFor(codeFromBot, 'код в Telegram');
    assert.equal(await status(order.id), 'draft', 'кнопка в Telegram не проводит платёж');
    assert.equal((await call('POST', `/api/orders/${order.id}/confirm`, { accountId: 'acc_main', method: 'sms', code: '000000' })).status, 403);
    const paid = await call('POST', `/api/orders/${order.id}/confirm`, { accountId: 'acc_main', method: 'sms', code });
    assert.equal(paid.status, 200);
    assert.equal(paid.body.status, 'booked');
    await waitFor(() => sent.some((entry) => entry.method === 'editMessageText' && /Подтверждено в приложении/.test(entry.text)), 'карточка после оплаты');
});

test('declining in Telegram cancels the draft in the bank', async () => {
    const order = await draft('Повтори последний платёж Демо Транс');
    await waitFor(() => sent.some((entry) => entry.reply_markup?.inline_keyboard?.flat().some((button) => button.callback_data === `dc:${order.id}`)), 'карточка платежа');
    press(`dc:${order.id}`);
    await waitFor(async () => (await status(order.id)) === 'cancelled', 'отмена в банке');
    await waitFor(() => sent.some((entry) => entry.method === 'editMessageText' && /Отклонено/.test(entry.text)), 'карточка после отказа');
});

test('the app picks where the code goes: SMS or Telegram', async () => {
    const order = await draft('Оплати RENT-11');
    const sms = await call('POST', `/api/orders/${order.id}/sms`, { accountId: 'acc_main', via: 'sms' });
    assert.match(sms.body.sms.text, /код \d{6}/u);
    const before = sent.length;
    const viaBot = await call('POST', `/api/orders/${order.id}/sms`, { accountId: 'acc_main', via: 'telegram' });
    assert.equal(viaBot.body.channel, 'telegram');
    assert.equal(viaBot.body.code, undefined, 'код идёт в Telegram, а не в ответ приложению');
    await waitFor(() => sent.length > before && codeFromBot(), 'код в Telegram');
});

test('/api/v1 needs its own token and the headers of the specification', async () => {
    const headers = (token) => ({ Authorization: token, 'X-Request-ID': '1' });
    assert.equal((await call('GET', '/api/v1/clients/2000000101', undefined, headers('Bearer demo'))).status, 200);
    assert.equal((await call('GET', '/api/v1/clients/2000000101', undefined, headers('Bearer other'))).status, 401);
    assert.equal((await call('GET', '/api/v1/clients/2000000101', undefined, { Authorization: 'Bearer demo' })).status, 400);
});

test('a payment cannot skip the confirmation', async () => {
    const order = await draft('Оплати RENT-11');
    const direct = await call('POST', `/bank/v1/payments/${order.id}/execute`, {});
    assert.equal(direct.status, 403);
    assert.equal(await status(order.id), 'draft');
});
