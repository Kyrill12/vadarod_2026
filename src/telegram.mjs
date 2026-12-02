import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';
import { hideAccount, hideName, hideRef, maskText } from './mask.mjs';

// Telegram is a remote control for quick decisions, not a second chat: drafts to confirm or decline,
// cash gap and tax warnings, payments far above the usual amount. Questions go to the app.
// The bot polls Telegram itself (getUpdates), so the server needs no public address.
// The bot never sends money: for a payment it delivers the one-time confirmation code, and the payment
// goes to the bank only when that code is entered in the app.
// Telegram is an outside service, so cards carry no personal data or requisites: payee names are shortened,
// accounts and documents show only their last characters, free text is masked. Amounts stay: they are what is decided.

const tickMs = 4000;
const linkLifetime = 10 * 60_000;
const gapDays = 14;
const taxDays = 10;
const dayMs = 86_400_000;

const escape = (text) => String(text ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const dates = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const dateText = (date) => dates.format(new Date(`${date}T00:00:00Z`));
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs);
const nextDate = (date) => new Date(Date.parse(`${date}T00:00:00Z`) + dayMs).toISOString().slice(0, 10);
const daysText = (count) => {
    const tail = count % 10 === 1 && count % 100 !== 11 ? 'день'
        : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? 'дня' : 'дней';
    return `${count} ${tail}`;
};
const paymentsText = (count) => `${count} ${count % 10 === 1 && count % 100 !== 11 ? 'платёж'
    : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? 'платежа' : 'платежей'}`;
const ratioText = (ratio) => ratio.toLocaleString('ru-RU', { maximumFractionDigits: 1 });

// The nearest unpaid tax bill and how much of it the balance covers after the bills due before it.
// The same rule as the tax pot card on the app's overview.
export function taxPot(data, available) {
    const open = data.bills.filter((bill) => !['paid', 'cancelled'].includes(bill.status) && bill.amount_minor > bill.settled_minor);
    const tax = open.filter((bill) => bill.category === 'tax').sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
    if (!tax) return null;
    const remaining = tax.amount_minor - tax.settled_minor;
    const otherDue = open.filter((bill) => bill.id !== tax.id && bill.due_date <= tax.due_date)
        .reduce((sum, bill) => sum + bill.amount_minor - bill.settled_minor, 0);
    return { bill: tax, remaining, covered: Math.min(remaining, Math.max(0, available - otherDue)) };
}

// An outgoing amount at least twice the average of the last three months to the same payee, with two earlier payments to compare.
export function unusualAmount(transactions, counterpartyId, amount, date) {
    const from = new Date(Date.parse(`${date}T00:00:00Z`) - 92 * dayMs).toISOString().slice(0, 10);
    const earlier = transactions.filter((entry) => entry.counterparty_id === counterpartyId && entry.amount_minor < 0
        && entry.status === 'booked' && entry.booking_date >= from && entry.booking_date < date);
    if (earlier.length < 2) return null;
    const average = Math.round(earlier.reduce((sum, entry) => sum - entry.amount_minor, 0) / earlier.length);
    return amount >= 2 * average ? { average, count: earlier.length, ratio: amount / average } : null;
}

export function createTelegram({ token, apiBase = 'https://api.telegram.org', file, bank, api, audit, snapshot, forecast,
    scheduledOrders, requestCode, orderFacts, checkActive = () => {} }) {
    const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    state.chats ??= {};
    state.cards ??= {};
    state.alerts ??= {};
    state.offset ??= 0;
    const save = () => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(state, null, 2));
    };
    const links = new Map();
    let username = null;
    let stopped = false;

    async function call(method, body) {
        const response = await fetch(`${apiBase}/bot${token}/${method}`, {
            method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body ?? {}), signal: AbortSignal.timeout(method === 'getUpdates' ? 40_000 : 10_000),
        });
        const result = await response.json().catch(() => null);
        if (!result?.ok) {
            // An unchanged card is not an error worth reporting.
            if (/message is not modified/i.test(result?.description ?? '')) return null;
            throw new Error(`Telegram ${method}: ${result?.description ?? `HTTP ${response.status}`}`);
        }
        return result.result;
    }
    const linkedChats = () => Object.keys(state.chats);
    const keyboard = (rows) => ({ inline_keyboard: rows.map((row) => row.map(([text, data]) => ({ text, callback_data: data }))) });

    async function sendCard(chatId, text, rows = []) {
        const message = await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML',
            ...(rows.length ? { reply_markup: keyboard(rows) } : {}) });
        return { chat_id: chatId, message_id: message.message_id };
    }
    // After a decision the card is redrawn in place: the buttons disappear and the outcome takes their place.
    // With rows the buttons stay, for a status line that does not end the decision.
    async function settle(messages, text, rows = []) {
        for (const { chat_id: chatId, message_id: messageId } of messages ?? []) {
            await call('editMessageText', { chat_id: chatId, message_id: messageId, text, parse_mode: 'HTML',
                reply_markup: keyboard(rows) }).catch((error) => console.warn(`[Telegram] ${error.message}`));
        }
    }
    const draftButtons = (order, unusual) => [[['🔑 Прислать код', `cd:${order.id}`], [unusual ? '🛑 Заблокировать' : '✖️ Отклонить', `dc:${order.id}`]]];
    async function broadcast(text, rows) {
        const sent = [];
        for (const chatId of linkedChats()) {
            try {
                sent.push(await sendCard(chatId, text, rows));
            } catch (error) {
                console.warn(`[Telegram] ${error.message}`);
            }
        }
        return sent;
    }
    function clock(company) {
        return new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: company.time_zone || 'UTC' }).format(new Date());
    }

    // Every draft of every account, with the account it belongs to.
    function allDrafts() {
        const main = snapshot('acc_main');
        const drafts = [];
        for (const account of main.accounts) {
            const data = account.id === main.accountId ? main : snapshot(account.id);
            const scheduled = scheduledOrders(account.id);
            for (const order of data.orders) {
                drafts.push({ order, data, account, scheduled: scheduled.get(order.id) ?? null });
            }
        }
        return drafts;
    }
    function findOrder(id) {
        return allDrafts().find(({ order }) => order.id === id) ?? null;
    }

    function draftText({ order, data, account }) {
        const unusual = unusualAmount(data.transactions, order.counterparty_id, order.amount_minor, data.company.business_date);
        const own = order.counterparty_id?.startsWith('cp_own_')
            ? data.accounts.find((entry) => entry.id === order.counterparty_id.slice('cp_own_'.length)) : null;
        const purpose = order.document_ref ? `Оплата по документу ${hideRef(order.document_ref)}`
            : own ? 'Перевод между своими счетами' : 'Платёж без номера документа';
        const lines = [
            '🧾 <b>Платёж ждёт подтверждения</b>',
            `Получатель: <b>${escape(own ? `свой ${hideAccount(own)}` : hideName(order.counterparty_name))}</b>`,
            `Сумма: <b>${formatMoney(order.amount_minor)}</b>`,
            `Назначение: ${escape(purpose)}`,
            `Счёт списания: ${hideAccount(account)}`,
            `Остаток после списания: ${formatMoney(account.available_balance_minor - order.amount_minor)}`,
        ];
        if (unusual) {
            lines.push('', `⚠️ <b>Сумма в ${ratioText(unusual.ratio)} раза выше обычной.</b> Средний платёж этому получателю за 3 месяца — `
                + `${formatMoney(unusual.average)} (${paymentsText(unusual.count)}). Проверьте счёт перед подтверждением.`);
        }
        // Bank warnings are free text, so they are masked like a question for the model.
        const masked = (text) => escape(maskText(text, [order.counterparty_name, data.company.name]).text);
        if (order.blocked) lines.push('', `⛔ ${masked(order.warnings?.[0] ?? 'Этот платёж нельзя провести.')}`);
        else if (order.warnings?.length) lines.push('', ...order.warnings.map((warning) => `ℹ️ ${masked(warning)}`));
        lines.push('', 'Чтобы провести платёж, получите код и введите его в приложении ФинПилот. Здесь платёж не проводится.');
        return { text: lines.join('\n'), unusual };
    }
    // How a draft was settled elsewhere, for a card whose buttons are no longer valid.
    function outcome({ order, scheduled }) {
        if (scheduled) return `🗓 Решение принято в приложении · автоплатёж ${dateText(scheduled)}`;
        if (order.status === 'cancelled') return '🚫 Решение принято в приложении · черновик отменён';
        if (order.status === 'draft') return null;
        return '✅ Подтверждено в приложении · платёж отправлен в банк';
    }

    // New drafts get a card; cards of drafts settled in the app lose their buttons.
    async function syncDrafts() {
        for (const entry of allDrafts()) {
            const { order, scheduled } = entry;
            const card = state.cards[order.id];
            if (!card) {
                const linkedBefore = linkedChats().some((chatId) => state.chats[chatId].linked_at <= order.created_at);
                if (order.status !== 'draft' || scheduled || order.blocked || !linkedBefore) continue;
                const { text, unusual } = draftText(entry);
                const messages = await broadcast(text, draftButtons(order, unusual));
                state.cards[order.id] = { text, messages, settled: false, unusual: Boolean(unusual) };
                save();
                audit.log({ type: 'telegram_card_sent', kind: 'draft', ...orderFacts(order), unusual: Boolean(unusual) });
            } else if (!card.settled && (order.status !== 'draft' || scheduled)) {
                card.settled = true;
                save();
                await settle(card.messages, `${card.text}\n\n${outcome(entry)}`);
            }
        }
    }

    // Warnings worked out from the forecast: a cash gap on any account, the next tax payment.
    async function syncAlerts() {
        const main = snapshot('acc_main');
        const today = main.company.business_date;
        // A snoozed warning comes back on the next banking day.
        for (const [key, alert] of Object.entries(state.alerts)) {
            if (alert.snoozed_until && alert.snoozed_until <= today) delete state.alerts[key];
        }
        const accounts = main.accounts.map((account) => {
            const data = account.id === main.accountId ? main : snapshot(account.id);
            return { account, data, days: forecast(data).daily.slice(0, gapDays + 1) };
        });
        for (const { account, data, days } of accounts) {
            const gap = days.find((day) => day.balance < 0);
            if (gap) await gapAlert(account, gap, days, accounts, data);
            const pot = taxPot(data, account.available_balance_minor);
            if (pot && daysBetween(today, pot.bill.due_date) <= taxDays && daysBetween(today, pot.bill.due_date) >= 0) {
                await taxAlert(account, pot, data);
            }
        }
        for (const { data } of accounts) await unusualDebits(data);
    }

    async function gapAlert(account, gap, days, accounts, data) {
        const key = `gap:${account.id}:${gap.date}`;
        if (state.alerts[key]) return;
        const today = data.company.business_date;
        const shortfall = -gap.balance;
        // A reserve is what another account keeps free over the same days, after its own payments.
        const reserve = accounts.filter((entry) => entry.account.id !== account.id)
            .map((entry) => ({ account: entry.account, free: Math.max(0, Math.min(...entry.days.map((day) => day.balance))) }))
            .sort((a, b) => b.free - a.free)[0];
        const take = reserve ? Math.min(shortfall, reserve.free) : 0;
        const debits = Object.entries(gap.sources).filter(([, amount]) => amount < 0)
            .map(([source, amount]) => `${escape(source)} ${formatMoney(-amount)}`).join(', ');
        const lines = [
            `⚠️ <b>Кассовый разрыв через ${daysText(daysBetween(today, gap.date))}</b>`,
            `${dateText(gap.date)} на счёте ••${String(account.number).slice(-4)} будет ${formatMoney(gap.balance)}: не хватит <b>${formatMoney(shortfall)}</b>.`,
            ...(debits ? [`Списания в этот день: ${debits}.`] : []),
            reserve ? `На счёте ••${String(reserve.account.number).slice(-4)} свободно ${formatMoney(reserve.free)} с учётом его платежей.` : 'Других счетов, с которых можно перевести деньги, нет.',
        ];
        const pot = taxPot(data, account.available_balance_minor);
        if (pot) lines.push(`Налоговая копилка: ${formatMoney(pot.covered)} из ${formatMoney(pot.remaining)}`);
        if (take && take < shortfall) lines.push(`Резерва хватит частично: останется найти ${formatMoney(shortfall - take)}.`);
        lines.push('', 'Это прогноз: он учитывает счета к оплате, ожидаемые поступления и регулярные платежи из выписки.');
        const rows = [[...(take ? [[`Перевести ${formatMoney(take)} из резерва`, `gp:${key}`]] : []), ['⏰ Напомнить завтра', `sz:${key}`]]];
        state.alerts[key] = { kind: 'gap', account_id: account.id, from: reserve?.account.id ?? null, amount_minor: take, text: lines.join('\n') };
        state.alerts[key].messages = await broadcast(state.alerts[key].text, rows);
        save();
        audit.log({ type: 'telegram_card_sent', kind: 'cash_gap', account_id: account.id, date: gap.date, shortfall_minor: shortfall });
    }

    async function taxAlert(account, pot, data) {
        const key = `tax:${pot.bill.id}`;
        if (state.alerts[key]) return;
        const left = daysBetween(data.company.business_date, pot.bill.due_date);
        const drafted = data.orders.some((order) => order.obligation_id === pot.bill.id && order.status === 'draft');
        const lines = [
            `🧾 <b>Налог ${left ? `через ${daysText(left)}` : 'сегодня'}</b>: ${formatMoney(pot.remaining)} до ${dateText(pot.bill.due_date)}`,
            `Получатель: ${escape(hideName(pot.bill.counterparty_name))}, документ ${hideRef(pot.bill.document_ref)}`,
            `Налоговая копилка: ${formatMoney(pot.covered)} из ${formatMoney(pot.remaining)}`,
            pot.covered < pot.remaining ? `Не хватает ${formatMoney(pot.remaining - pot.covered)} с учётом других счетов до этой даты.`
                : 'Остатка хватает с учётом других счетов до этой даты.',
        ];
        const rows = [[...(drafted ? [] : [['Подготовить платёж', `tx:${key}`]]), ['⏰ Напомнить завтра', `sz:${key}`]]];
        state.alerts[key] = { kind: 'tax', account_id: account.id, bill_id: pot.bill.id, text: lines.join('\n') };
        state.alerts[key].messages = await broadcast(state.alerts[key].text, rows);
        save();
        audit.log({ type: 'telegram_card_sent', kind: 'tax', account_id: account.id, bill_id: pot.bill.id, covered_minor: pot.covered });
    }

    // Debits the client did not send through FinPilot (no payment order behind them) that are far above the usual amount.
    async function unusualDebits(data) {
        const ordered = new Set(data.orders.map((order) => order.booked_transaction_id).filter(Boolean));
        const since = new Date(Date.parse(`${data.company.business_date}T00:00:00Z`) - 3 * dayMs).toISOString().slice(0, 10);
        for (const entry of data.transactions) {
            const key = `debit:${entry.id}`;
            if (state.alerts[key] || entry.amount_minor >= 0 || entry.status === 'cancelled' || ordered.has(entry.id)
                || (entry.booking_date ?? entry.occurred_at.slice(0, 10)) < since) continue;
            const date = entry.booking_date ?? entry.occurred_at.slice(0, 10);
            const unusual = unusualAmount(data.transactions, entry.counterparty_id, -entry.amount_minor, date);
            if (!unusual) continue;
            const text = [
                '🚨 <b>Необычное списание</b>',
                `${escape(entry.counterparty_name ? hideName(entry.counterparty_name) : 'Списание по корпоративной карте')}: <b>${formatMoney(-entry.amount_minor)}</b>, ${dateText(date)}${entry.status === 'pending' ? ' (в обработке)' : ''}`,
                `Это в ${ratioText(unusual.ratio)} раза больше среднего за 3 месяца: ${formatMoney(unusual.average)} (${paymentsText(unusual.count)}).`,
                `Назначение: ${escape(maskText(entry.description ?? '', [entry.counterparty_name, data.company.name]).text)}`,
            ].join('\n');
            state.alerts[key] = { kind: 'debit', account_id: data.accountId, transaction_id: entry.id, text };
            state.alerts[key].messages = await broadcast(text, [[['Оспорить', `ds:${key}`], ['Это норма', `ok:${key}`], ['⏰ Напомнить завтра', `sz:${key}`]]]);
            save();
            audit.log({ type: 'telegram_card_sent', kind: 'unusual_debit', account_id: data.accountId, transaction_id: entry.id, amount_minor: -entry.amount_minor });
        }
    }

    // ---- Incoming updates ----

    async function reply(chatId, text, extra = {}) {
        await call('sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', ...extra });
    }
    const appButton = () => process.env.FINPILOT_TELEGRAM_APP_URL?.trim()
        ? { reply_markup: { inline_keyboard: [[{ text: 'Открыть ФинПилот', url: process.env.FINPILOT_TELEGRAM_APP_URL.trim() }]] } } : {};

    async function onMessage(message) {
        const chatId = String(message.chat.id);
        const text = message.text?.trim() ?? '';
        const start = /^\/start(?:@\w+)?(?:\s+(\S+))?$/.exec(text);
        if (start?.[1]) {
            const link = links.get(start[1]);
            links.delete(start[1]);
            if (!link || link.expires < Date.now() || message.chat.type !== 'private') {
                await reply(chatId, 'Код привязки устарел или неверный. Откройте в приложении ФинПилот «Подключить Telegram» ещё раз.');
                return;
            }
            state.chats[chatId] = { user_id: message.from?.id ?? null, linked_at: new Date().toISOString() };
            save();
            audit.log({ type: 'telegram_linked', actor: 'user', chat: 'private' });
            await reply(chatId, '✅ <b>Чат привязан к ФинПилоту.</b>\nСюда будут приходить платежи на одобрение, предупреждения о кассовом разрыве, '
                + 'налогах и необычных списаниях. Деньги не двигаются без вашего решения.');
            return;
        }
        if (!state.chats[chatId]) {
            await reply(chatId, 'Чтобы получать платежи на одобрение, привяжите этот чат: в приложении ФинПилот на главном экране нажмите «Подключить Telegram».');
            return;
        }
        // The bot does not answer questions: one line and the way to the app.
        await reply(chatId, 'Я — пульт быстрых решений: присылаю платежи на одобрение и предупреждения. '
            + 'Задать вопрос и посмотреть графики можно в приложении ФинПилот 👇', appButton());
    }

    async function onCallback(query) {
        const chatId = String(query.message?.chat.id ?? '');
        const answer = (text, alert = false) => call('answerCallbackQuery', { callback_query_id: query.id, text, show_alert: alert });
        const chat = state.chats[chatId];
        // Only the person who linked the chat can decide.
        if (!chat || (chat.user_id && chat.user_id !== query.from?.id)) {
            await answer('Этот чат не привязан к ФинПилоту.', true);
            return;
        }
        const [action, ...rest] = String(query.data ?? '').split(':');
        const target = rest.join(':');
        try {
            // A code or a new draft needs an active plan, as in the app; declining and snoozing do not.
            if (['cd', 'gp', 'tx'].includes(action)) checkActive();
            if (action === 'cd' || action === 'dc') await decideDraft(action, target, chatId, answer);
            else await decideAlert(action, target, answer);
        } catch (error) {
            const message = error instanceof BankError ? error.message : 'Не удалось выполнить действие. Попробуйте в приложении.';
            if (!(error instanceof BankError)) console.error(error);
            await answer(message, true);
        }
    }

    async function decideDraft(action, orderId, chatId, answer) {
        const entry = findOrder(orderId);
        const card = state.cards[orderId];
        if (!entry) {
            await answer('Платёж не найден.', true);
            return;
        }
        const { order, data } = entry;
        // A second press, or a decision already made in the app.
        if (order.status !== 'draft' || entry.scheduled || card?.settled) {
            await answer(card?.decided_here ? 'Решение уже принято.' : 'Решение уже принято в приложении.');
            if (card && !card.settled) {
                card.settled = true;
                save();
                await settle(card.messages, `${card.text}\n\n${outcome(entry)}`);
            }
            return;
        }
        const time = clock(data.company);
        if (action === 'dc') {
            const cancelled = bank.cancel(order.id);
            audit.log({ type: 'payment_cancelled', actor: 'user', channel: 'telegram', ...orderFacts(cancelled), result: 'not_sent' });
            Object.assign(card ?? {}, { settled: true, decided_here: true });
            save();
            await answer('Платёж отклонён. Деньги не списаны.');
            await settle(card?.messages, `${card?.text ?? ''}\n\n🛡 Отклонено в ${time} · Средства сохранены`);
            return;
        }
        if (order.blocked) {
            await answer(order.warnings?.[0] ?? 'Этот платёж нельзя провести.', true);
            return;
        }
        // Only the code goes to Telegram, to this chat alone; the payment waits for it in the app.
        const { code, message } = requestCode(order);
        await deliverCode(chatId, code, message);
        await answer('Код отправлен в этот чат. Введите его в приложении.');
        await settle(card?.messages, `${card?.text ?? ''}\n\n🔑 Код отправлен в ${time} · введите его в приложении`, draftButtons(order, card?.unusual));
    }

    async function deliverCode(chatId, code, message) {
        await call('sendMessage', { chat_id: chatId, parse_mode: 'HTML', text: [
            // Hidden under a spoiler: the code shows only when tapped, not in notifications or over the shoulder.
            `🔑 <b>Код подтверждения:</b> <tg-spoiler>${code}</tg-spoiler>`,
            escape(message),
            'Введите его в приложении ФинПилот в окне подтверждения платежа. Код действует 5 минут, новый код отменяет старый.',
        ].join('\n') });
    }

    async function decideAlert(action, key, answer) {
        const alert = state.alerts[key];
        if (!alert || alert.done) {
            await answer('Решение уже принято.');
            return;
        }
        const data = snapshot(alert.account_id);
        const time = clock(data.company);
        const finish = async (status, note) => {
            alert.done = true;
            save();
            await answer(note);
            await settle(alert.messages, `${alert.text}\n\n${status}`);
        };
        if (action === 'sz') {
            alert.snoozed_until = nextDate(data.company.business_date);
            audit.log({ type: 'telegram_snoozed', kind: alert.kind, key });
            await finish(`⏰ Напомню ${dateText(alert.snoozed_until)}`, 'Напомню на следующий банковский день.');
        } else if (action === 'gp' && alert.kind === 'gap' && alert.from) {
            // Moving money is only prepared here: the transfer arrives as its own card to approve.
            const target = data.accounts.find((account) => account.id === alert.account_id);
            const payee = api.post('/counterparties', { account_number: target.number, name: target.name });
            const order = api.post('/payments', { account_id: alert.from, counterparty_id: payee.id, amount_minor: alert.amount_minor });
            audit.log({ type: 'draft_created', channel: 'telegram', reason: 'cash_gap', ...orderFacts(order) });
            await finish(`📝 Черновик перевода подготовлен в ${time} · подтвердите его в следующем сообщении`, 'Черновик перевода готов.');
            await syncDrafts();
        } else if (action === 'tx' && alert.kind === 'tax') {
            const bill = data.bills.find((entry) => entry.id === alert.bill_id);
            const order = api.post('/payments', { account_id: alert.account_id, counterparty_id: bill.counterparty_id,
                amount_minor: bill.amount_minor - bill.settled_minor, obligation_id: bill.id, document_ref: bill.document_ref });
            audit.log({ type: 'draft_created', channel: 'telegram', reason: 'tax', ...orderFacts(order) });
            await finish(`📝 Черновик налогового платежа подготовлен в ${time} · подтвердите его в следующем сообщении`, 'Черновик платежа готов.');
            await syncDrafts();
        } else if (action === 'ds' && alert.kind === 'debit') {
            audit.log({ type: 'dispute_requested', channel: 'telegram', account_id: alert.account_id, transaction_id: alert.transaction_id });
            await finish(`📨 Отправлено на проверку в ${time} · банк свяжется с вами`, 'Заявка на проверку записана.');
        } else if (action === 'ok' && alert.kind === 'debit') {
            audit.log({ type: 'debit_marked_normal', channel: 'telegram', account_id: alert.account_id, transaction_id: alert.transaction_id });
            await finish(`👌 Отмечено как норма в ${time}`, 'Отмечено.');
        } else {
            await answer('Это действие больше недоступно.');
        }
    }

    // ---- Loops ----

    async function poll() {
        let failures = 0;
        while (!stopped) {
            try {
                const updates = await call('getUpdates', { offset: state.offset, timeout: 25, allowed_updates: ['message', 'callback_query'] });
                failures = 0;
                for (const update of updates) {
                    state.offset = update.update_id + 1;
                    save();
                    try {
                        if (update.message) await onMessage(update.message);
                        else if (update.callback_query) await onCallback(update.callback_query);
                    } catch (error) {
                        console.warn(`[Telegram] ${error.message}`);
                    }
                }
            } catch (error) {
                if (!failures++) console.warn(`[Telegram] Нет связи с Telegram: ${error.message}. Повторяю.`);
                await new Promise((resolve) => setTimeout(resolve, Math.min(30_000, 2000 * failures)));
            }
        }
    }

    let busy = false;
    async function tick() {
        if (busy || !linkedChats().length) return;
        busy = true;
        try {
            await syncDrafts();
            await syncAlerts();
        } catch (error) {
            console.warn(`[Telegram] ${error.message}`);
        } finally {
            busy = false;
        }
    }

    return {
        async start() {
            try {
                username = (await call('getMe')).username;
                console.log(`[Telegram] Бот @${username} подключён.`);
            } catch (error) {
                console.warn(`[Telegram] Бот не запущен: ${error.message}`);
                return;
            }
            poll();
            setInterval(tick, tickMs).unref();
        },
        stop() {
            stopped = true;
        },
        status() {
            return { enabled: Boolean(username), bot: username, linked: linkedChats().length };
        },
        // A code the app asked for: sent to every linked chat. Throws if none of them received it.
        async sendCode(code, message) {
            let delivered = 0;
            for (const chatId of linkedChats()) {
                try {
                    await deliverCode(chatId, code, message);
                    delivered += 1;
                } catch (error) {
                    console.warn(`[Telegram] ${error.message}`);
                }
            }
            if (!delivered) throw new Error('ни один привязанный чат не получил код');
        },
        // A one-time code the app opens as t.me/<bot>?start=<code>; pressing Start in Telegram links the chat.
        link() {
            if (!username) throw new BankError('Telegram-бот не запущен на сервере.', 503);
            const code = randomBytes(12).toString('base64url');
            links.set(code, { expires: Date.now() + linkLifetime });
            audit.log({ type: 'telegram_link_requested', actor: 'user' });
            return { link: `https://t.me/${username}?start=${code}`, expires_at: new Date(Date.now() + linkLifetime).toISOString() };
        },
    };
}
