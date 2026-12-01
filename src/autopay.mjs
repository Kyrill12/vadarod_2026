import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';
import { dateText, financeAgent } from './finance-agent.mjs';
import { findRecurring, plannedFor } from './recurring.mjs';

const dayMs = 86_400_000;
const unpaid = (bill) => ['open', 'partially_paid'].includes(bill.status);
const total = (entries) => entries.reduce((sum, entry) => sum + entry.amount_minor, 0);
export const addDays = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / dayMs);

// Reminders open a week before the payment, again the day before, and on the day itself.
function stageOf(daysLeft) {
    if (daysLeft <= 0) return 'today';
    if (daysLeft === 1) return 'day';
    return daysLeft <= 7 ? 'week' : null;
}

// Bills to pay and planned recurring payments that have a payee the bank can send money to.
function candidates(data, planned) {
    const asOf = data.company.business_date;
    const bills = data.bills.filter(unpaid).map((bill) => ({
        id: `bill:${bill.id}`, kind: 'bill', title: bill.counterparty_name, document_ref: bill.document_ref,
        counterparty_id: bill.counterparty_id, obligation_id: bill.id, due_date: bill.due_date,
        date: bill.due_date < asOf ? asOf : bill.due_date, amount_minor: bill.amount_minor - bill.settled_minor,
    }));
    const plans = plannedFor(data, planned).filter(({ key }) => !key.startsWith('category:')).map((entry) => ({
        id: `plan:${entry.key}:${entry.date}`, kind: 'planned', title: entry.title, document_ref: null,
        counterparty_id: entry.key, obligation_id: null, due_date: entry.date, date: entry.date < asOf ? asOf : entry.date,
        amount_minor: entry.amount_minor,
    }));
    return [...bills, ...plans];
}

// Should the user pay this on its date? Counts money now, everything else due by then and receipts not yet in.
function analyze(data, item, planned) {
    const position = financeAgent.position(data);
    const available = position.balance.available_minor;
    const others = position.outflows.filter((entry) => entry.obligation_id !== item.obligation_id && entry.date <= item.date);
    const otherPlans = plannedFor(data, planned).filter((entry) => `plan:${entry.key}:${entry.date}` !== item.id && entry.date <= item.date);
    const othersMinor = total(others) + total(otherPlans);
    const inflows = position.inflows.filter((entry) => entry.date <= item.date);
    const inflowMinor = total(inflows);
    const left = available - othersMinor - item.amount_minor;
    const when = dateText(item.date);

    let verdict;
    if (available < item.amount_minor) {
        verdict = { kind: 'short', title: 'Сейчас не хватает денег', text: `На счёте ${formatMoney(available)}, а платёж ${formatMoney(item.amount_minor)}. Пополните счёт или перенесите оплату.` };
    } else if (left >= 0) {
        verdict = { kind: 'pay', title: 'Можно платить', text: `После этого и других платежей до ${when} останется ${formatMoney(left)}.` };
    } else if (left + inflowMinor >= 0) {
        verdict = { kind: 'wait', title: 'Лучше подтвердить после поступления',
            text: `Денег хватит, только если до ${when} придёт ${formatMoney(inflowMinor)} (${inflows.map(({ counterparty_name }) => counterparty_name).join(', ')}).` };
    } else {
        verdict = { kind: 'short', title: 'Не хватит на все платежи', text: `К ${when} не хватит ${formatMoney(-left)} даже с ожидаемыми поступлениями.` };
    }

    const rows = [
        { label: 'На счёте сейчас', value: formatMoney(available) },
        { label: `Другие платежи до ${when}`, value: othersMinor ? `−${formatMoney(othersMinor)}` : '—', tone: othersMinor ? 'negative' : null },
        { label: 'Останется после платежа', value: left >= 0 ? formatMoney(left) : `−${formatMoney(-left)}`, tone: left >= 0 ? 'positive' : 'negative' },
    ];
    if (inflowMinor) rows.push({ label: `Ожидается до ${when}`, value: `+${formatMoney(inflowMinor)}` });

    // Compare with what this payee usually gets, when the statement shows a monthly habit.
    const notes = [];
    const habit = findRecurring(data).suggestions.find(({ key }) => key === item.counterparty_id);
    const paid = habit?.sources.filter(({ kind }) => kind === 'payment').map(({ amount_minor }) => amount_minor) ?? [];
    if (paid.length) {
        const usual = [...paid].sort((a, b) => a - b)[Math.floor((paid.length - 1) / 2)];
        const change = Math.round((item.amount_minor - usual) / usual * 100);
        if (Math.abs(change) >= 10) {
            notes.push({ tone: 'warning', text: `Сумма на ${Math.abs(change)}% ${change > 0 ? 'больше' : 'меньше'}, чем обычно (${formatMoney(usual)}). Проверьте счёт.` });
        } else {
            notes.push({ tone: 'info', text: `Сумма как обычно: в прошлые месяцы ${formatMoney(usual)}.` });
        }
    }
    return { ...verdict, rows, notes };
}

export function createAutopay(file, bank) {
    const store = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const save = () => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(store, null, 2));
    };
    const account = (accountId) => (store[accountId] ??= { entries: [], events: [] });
    const event = (accountId, date, tone, text) => account(accountId).events.unshift({ date, tone, text, at: new Date().toISOString() });

    function find(data, planned, itemId) {
        const item = candidates(data, planned).find(({ id }) => id === itemId);
        if (!item) throw new BankError('Платёж не найден среди предстоящих.', 404);
        return item;
    }

    // Pays every approved payment whose date has come, checking money and the bill once more first.
    function runDue() {
        const asOf = bank.company.business_date;
        const done = [];
        for (const [accountId, { entries }] of Object.entries(store)) {
            for (const entry of entries.filter(({ status, date }) => status === 'approved' && date <= asOf)) {
                try {
                    const order = bank.snapshot(accountId).orders.find(({ id }) => id === entry.order_id);
                    if (!order || order.status !== 'draft') throw new BankError('Поручение уже проведено или отменено.');
                    if (order.blocked) throw new BankError(order.warnings[0]);
                    bank.confirm(order.id);
                    entry.status = 'paid';
                    entry.result = `Проведён ${dateText(asOf)}`;
                    event(accountId, asOf, 'positive', `Автоплатёж проведён: ${entry.title}, ${formatMoney(entry.amount_minor)}.`);
                } catch (error) {
                    if (!(error instanceof BankError)) throw error;
                    entry.status = 'failed';
                    entry.result = error.message;
                    try { bank.cancel(entry.order_id); } catch { /* the order is no longer a draft */ }
                    event(accountId, asOf, 'negative', `Автоплатёж не проведён: ${entry.title}. ${error.message}`);
                }
                done.push({ accountId, ...entry });
            }
        }
        if (done.length) save();
        return done;
    }

    return {
        runDue,
        list(data, planned) {
            const asOf = data.company.business_date;
            const { entries, events } = account(data.accountId);
            const open = candidates(data, planned);
            const items = open.flatMap((item) => {
                const entry = entries.find(({ id, status }) => id === item.id && status === 'approved');
                const failed = entries.find(({ id, status }) => id === item.id && status === 'failed');
                const daysLeft = daysBetween(asOf, item.date);
                const stage = stageOf(daysLeft);
                if (!stage && !entry) return [];
                return [{ ...item, days_left: daysLeft, stage, status: entry ? 'approved' : 'waiting', order_id: entry?.order_id ?? null,
                    last_failure: entry ? null : failed?.result ?? null, analysis: entry ? null : analyze(data, item, planned) }];
            });
            // Recently finished autopayments stay visible for a week with their outcome, unless the payment is still due.
            const finished = entries.filter(({ id, status, date }) => ['paid', 'failed'].includes(status) && daysBetween(date, asOf) <= 7
                && !open.some((item) => item.id === id))
                .map((entry) => ({ ...entry, days_left: daysBetween(asOf, entry.date), stage: null, analysis: null }));
            return { today: asOf, items: [...items, ...finished].sort((a, b) => a.date.localeCompare(b.date)), events: events.slice(0, 20) };
        },
        // Creates the draft the user will confirm in advance, for the item's own amount and payee.
        prepare(data, planned, itemId) {
            const item = find(data, planned, itemId);
            if (account(data.accountId).entries.some(({ id, status }) => id === itemId && status === 'approved')) {
                throw new BankError('Этот платёж уже запланирован.', 409);
            }
            const order = bank.draftPayment({ account_id: data.accountId, counterparty_id: item.counterparty_id,
                obligation_id: item.obligation_id, document_ref: item.document_ref, amount_minor: item.amount_minor });
            return { order, executeOn: item.date, item };
        },
        approve(data, planned, itemId, order, executeOn) {
            const item = find(data, planned, itemId);
            if (order.counterparty_id !== item.counterparty_id || order.amount_minor !== item.amount_minor
                || (order.obligation_id ?? null) !== item.obligation_id || executeOn !== item.date) {
                throw new BankError('Поручение не совпадает с запланированным платежом.', 409);
            }
            const { entries } = account(data.accountId);
            const list = entries.filter(({ id }) => id !== itemId);
            list.push({ id: itemId, kind: item.kind, title: item.title, document_ref: item.document_ref, counterparty_id: item.counterparty_id,
                obligation_id: item.obligation_id, date: executeOn, amount_minor: item.amount_minor, order_id: order.id,
                status: 'approved', approved_at: new Date().toISOString(), result: null });
            store[data.accountId].entries = list;
            event(data.accountId, data.company.business_date, 'info', `Автоплатёж подтверждён: ${item.title}, ${formatMoney(item.amount_minor)} — ${dateText(executeOn)}.`);
            save();
            if (executeOn <= data.company.business_date) runDue();
            return list.find(({ id }) => id === itemId);
        },
        cancel(accountId, itemId) {
            const entry = account(accountId).entries.find(({ id, status }) => id === itemId && status === 'approved');
            if (!entry) throw new BankError('Запланированный платёж не найден.', 404);
            entry.status = 'cancelled';
            try { bank.cancel(entry.order_id); } catch { /* already gone */ }
            event(accountId, bank.company.business_date, 'info', `Автоплатёж отменён: ${entry.title}.`);
            save();
            return entry;
        },
        // Autopayments approved on all accounts and still waiting for their date; the plan limits how many there can be.
        approvedCount(exceptId = null) {
            return Object.values(store).reduce((count, { entries }) =>
                count + entries.filter(({ id, status }) => status === 'approved' && id !== exceptId).length, 0);
        },
        // Orders waiting for their date: shown as scheduled and not payable by hand meanwhile.
        scheduledOrders(accountId) {
            return new Map(account(accountId).entries.filter(({ status }) => status === 'approved').map((entry) => [entry.order_id, entry.date]));
        },
    };
}
