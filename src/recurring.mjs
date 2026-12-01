import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';
import { dateText } from './finance-agent.mjs';

const monthOf = (date) => date.slice(0, 7);
const pad = (number) => String(number).padStart(2, '0');
const lowerMedian = (values) => [...values].sort((a, b) => a - b)[Math.floor((values.length - 1) / 2)];
const monthsApart = (from, to) => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
const months = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });
// Payments the bank shows without a payee are named by their kind.
const kinds = { fee: 'Банковское обслуживание', interest: 'Проценты банку', tax: 'Налоги' };
export const monthName =(month) => months.format(new Date(`${month}-01T00:00:00Z`));

function shiftMonth(month, by) {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + by);
    return date.toISOString().slice(0, 7);
}

function daysIn(month) {
    const date = new Date(`${month}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + 1, 0);
    return date.getUTCDate();
}

// Outgoing payments to the same payee (or of the same kind, when the bank shows no payee) grouped by month.
function groups(data) {
    const result = new Map();
    for (const entry of data.transactions) {
        if (entry.status !== 'booked' || entry.amount_minor >= 0) continue;
        const key = entry.counterparty_id ?? `category:${entry.category}`;
        if (!result.has(key)) result.set(key, []);
        result.get(key).push(entry);
    }
    return result;
}

// A schedule is one payment a month, at least two months in a row, still going, with amounts within 1.5x of each other.
// Several payments in one month (material purchases) or one-off payments (a tax) are not a schedule.
export function findRecurring(data) {
    const asOf = data.company.business_date;
    const month = shiftMonth(monthOf(asOf), 1);
    const suggestions = [];
    for (const [key, entries] of groups(data)) {
        const paid = [...entries].sort((a, b) => a.booking_date.localeCompare(b.booking_date));
        const paidMonths = paid.map(({ booking_date }) => monthOf(booking_date));
        if (new Set(paidMonths).size !== paidMonths.length || paid.length < 2) continue;
        if (paidMonths.some((value, index) => index && monthsApart(paidMonths[index - 1], value) !== 1)) continue;
        const amounts = paid.map(({ amount_minor }) => -amount_minor);
        if (Math.max(...amounts) > Math.min(...amounts) * 1.5) continue;

        // An invoice after the last payment continues the schedule and carries the newest price.
        const last = paid.at(-1);
        const bills = data.bills.filter((bill) => bill.counterparty_id === last.counterparty_id && bill.status !== 'cancelled'
            && bill.due_date > last.booking_date).sort((a, b) => a.due_date.localeCompare(b.due_date));
        const lastMonth = bills.length ? monthOf(bills.at(-1).due_date) : monthOf(last.booking_date);
        if (monthsApart(lastMonth, monthOf(asOf)) > 1) continue;

        const days = paid.map(({ booking_date }) => Number(booking_date.slice(8)));
        const latestBill = bills.at(-1);
        const invoice = data.bills.find((bill) => bill.counterparty_id === last.counterparty_id && bill.status !== 'cancelled'
            && monthOf(bill.due_date) === month);
        suggestions.push({
            key,
            title: last.counterparty_name ?? kinds[last.category] ?? last.description,
            category: last.category,
            month,
            date: `${month}-${pad(Math.min(lowerMedian(days), daysIn(month)))}`,
            amount_minor: latestBill ? latestBill.amount_minor : amounts.at(-1),
            amount_basis: latestBill ? `по счёту ${latestBill.document_ref}` : 'по последнему платежу',
            steady_day: Math.max(...days) - Math.min(...days) <= 4,
            months_in_row: paid.length + bills.filter((bill) => monthOf(bill.due_date) !== monthOf(last.booking_date)).length,
            sources: [
                ...paid.map((entry) => ({ kind: 'payment', date: entry.booking_date, amount_minor: -entry.amount_minor,
                    description: entry.description, document_ref: entry.document_ref })),
                ...bills.map((bill) => ({ kind: 'bill', date: bill.due_date, amount_minor: bill.amount_minor - bill.settled_minor,
                    description: `Счёт ${bill.document_ref}`, document_ref: bill.document_ref })),
            ],
            invoice: invoice ? { document_ref: invoice.document_ref, due_date: invoice.due_date, amount_minor: invoice.amount_minor } : null,
        });
    }
    return { month, suggestions: suggestions.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title)) };
}

// A planned entry stays in the calendar until a real invoice or payment for that payee appears in the same month.
export function plannedFor(data, planned) {
    return planned.flatMap((entry) => {
        const counterparty = entry.key.startsWith('category:') ? null : entry.key;
        const sameMonth = (date) => date && monthOf(date) === monthOf(entry.date);
        const bill = counterparty && data.bills.find((item) => item.counterparty_id === counterparty && item.status !== 'cancelled' && sameMonth(item.due_date));
        const paid = data.transactions.find((item) => item.status === 'booked' && item.amount_minor < 0 && sameMonth(item.booking_date)
            && (counterparty ? item.counterparty_id === counterparty : !item.counterparty_id && `category:${item.category}` === entry.key));
        return bill || paid ? [] : [entry];
    });
}

export const recurringCard = ({ month, suggestions }) => suggestions.length ? {
    lead: `Нашёл в выписке регулярные платежи. Предлагаю запланировать их на ${monthName(month)}:`,
    title: `Регулярные платежи · ${monthName(month)}`,
    items: suggestions.map((item) => ({
        title: item.title,
        subtitle: `≈ ${dateText(item.date)} · ${item.months_in_row} мес. подряд · ${item.amount_basis}`,
        amount: formatMoney(item.amount_minor),
        badge: item.invoice ? { text: `счёт ${item.invoice.document_ref} уже выставлен`, tone: 'info' }
            : item.steady_day ? null : { text: 'дата плавает', tone: 'warning' },
    })),
    rows: [{ label: 'Итого', value: formatMoney(suggestions.reduce((sum, item) => sum + item.amount_minor, 0)) }],
    notes: [{ tone: 'info', text: 'Проверьте даты и суммы и добавьте нужные платежи в календарь. Когда придёт счёт, он заменит запись.' }],
    choices: [{ label: 'Открыть в календаре', open: 'recurring' }],
} : null;

export const recurringText = ({ month, suggestions }) => suggestions.length
    ? [`Регулярные платежи на ${monthName(month)}:`, ...suggestions.map((item) =>
        `• ${item.title} · ${formatMoney(item.amount_minor)} · ≈ ${dateText(item.date)}`)].join('\n')
    : 'В выписке не нашлось платежей, которые повторяются каждый месяц.';

// What the user put into the calendar, per account, next to the bank database.
export function createPlanStore(file) {
    const plans = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    const save = () => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(plans, null, 2));
    };
    return {
        list: (accountId) => plans[accountId] ?? [],
        add(accountId, suggestion, { date, amountMinor }) {
            if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))
                || monthOf(date) !== suggestion.month) {
                throw new BankError(`Выберите дату в пределах месяца: ${monthName(suggestion.month)}.`);
            }
            if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) throw new BankError('Укажите положительную сумму.');
            const list = (plans[accountId] ??= []).filter((entry) => !(entry.key === suggestion.key && monthOf(entry.date) === suggestion.month));
            list.push({ key: suggestion.key, title: suggestion.title, category: suggestion.category, date, amount_minor: amountMinor,
                added_at: new Date().toISOString() });
            plans[accountId] = list.sort((a, b) => a.date.localeCompare(b.date));
            save();
            return plans[accountId];
        },
        remove(accountId, key, month) {
            plans[accountId] = (plans[accountId] ?? []).filter((entry) => !(entry.key === key && monthOf(entry.date) === month));
            save();
            return plans[accountId];
        },
    };
}
