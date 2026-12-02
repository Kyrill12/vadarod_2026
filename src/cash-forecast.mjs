import { financeAgent } from './finance-agent.mjs';
import { findRecurring } from './recurring.mjs';

const dayMs = 86_400_000;
const time = (date) => Date.parse(`${date}T00:00:00Z`);
const dateKey = (value) => new Date(value).toISOString().slice(0, 10);
const weekday = (date) => new Date(time(date)).getUTCDay();
const payeeKey = (item) => item.counterparty_id ?? `category:${item.category}`;
function median(values) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor((sorted.length - 1) / 2)];
}
const monthIndex = (date) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

export function cashForecast(data, planned, { allDays = false, receiptDelays = new Map(), excludedReceiptIds = new Set() } = {}) {
    const position = financeAgent.position(data);
    const today = position.as_of;
    const start = time(today);
    const tomorrow = dateKey(start + dayMs);
    const days = new Map();
    const months = [];
    const first = new Date(time(`${today.slice(0, 7)}-01`));
    for (let offset = 0; offset < 12; offset++) {
        const end = dateKey(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + offset + 1, 0));
        months.push({ date: end, incoming: 0, outgoing: 0, balance: 0, sources: {} });
    }
    for (let cursor = start; cursor <= time(months.at(-1).date); cursor += dayMs) {
        const date = dateKey(cursor);
        days.set(date, { date, incoming: 0, outgoing: 0, balance: 0, sources: {} });
    }
    function add(date, amount, source) {
        const day = days.get(date);
        if (!day || !amount) return;
        if (amount > 0) day.incoming += amount;
        else day.outgoing -= amount;
        day.sources[source] = (day.sources[source] ?? 0) + amount;
    }

    const history = data.transactions.filter((item) => item.status === 'booked' && item.booking_date <= today);
    const knownMonths = new Set();
    const billedPayees = new Set();
    for (const bill of data.bills.filter((item) => item.status !== 'cancelled')) {
        knownMonths.add(`${payeeKey(bill)}:${bill.due_date.slice(0, 7)}`);
        billedPayees.add(payeeKey(bill));
    }
    for (const item of position.outflows) {
        const date = item.overdue ? tomorrow : item.date;
        add(date, -item.amount_minor, item.category === 'tax' ? 'Налог' : 'Счета и поручения');
        knownMonths.add(`${payeeKey(item)}:${date.slice(0, 7)}`);
    }
    for (const item of planned) {
        const monthKey = `${item.key}:${item.date.slice(0, 7)}`;
        if (knownMonths.has(monthKey)) continue;
        add(item.date < today ? tomorrow : item.date, -item.amount_minor, 'Платежи в календаре');
        knownMonths.add(monthKey);
    }

    const invoicedCustomers = new Set(data.receivables.map((item) => item.counterparty_id));
    const sales = new Map();
    for (const entry of history) {
        if (entry.category !== 'sales' || entry.amount_minor <= 0 || !entry.counterparty_id) continue;
        const customer = entry.counterparty_id;
        if (!sales.has(customer)) sales.set(customer, []);
        sales.get(customer).push(entry);
    }
    const receiptMonths = new Set();
    for (const item of [...position.inflows, ...position.overdue_inflows]) {
        const paidDates = (sales.get(item.counterparty_id) ?? []).map((entry) => Number(entry.booking_date.slice(8)));
        let date = item.status === 'overdue' ? tomorrow : item.date;
        if (item.source === 'receivable' && item.status !== 'overdue' && !item.pending_transaction_id && paidDates.length >= 2) {
            const expected = new Date(time(item.expected_date));
            const lastDay = new Date(Date.UTC(expected.getUTCFullYear(), expected.getUTCMonth() + 1, 0)).getUTCDate();
            const typicalDay = median(paidDates);
            expected.setUTCDate(Math.max(expected.getUTCDate(), Math.min(typicalDay, lastDay)));
            date = dateKey(expected.getTime());
        }
        const delay = receiptDelays.get(item.id);
        if (delay) date = dateKey(time(date) + delay * dayMs);
        if (!excludedReceiptIds.has(item.id)) add(date, item.amount_minor, 'Ожидаемые поступления');
        receiptMonths.add(`${item.counterparty_id}:${item.expected_date.slice(0, 7)}`);
        receiptMonths.add(`${item.counterparty_id}:${date.slice(0, 7)}`);
    }

    const recurringCustomers = new Set();
    for (const [customer, entries] of sales) {
        const recent = entries.filter((entry) => {
            const age = monthIndex(today) - monthIndex(entry.booking_date);
            return age >= 0 && age <= 2;
        });
        const totals = new Map();
        for (const entry of recent) {
            const month = entry.booking_date.slice(0, 7);
            totals.set(month, (totals.get(month) ?? 0) + entry.amount_minor);
        }
        if (totals.size < 3) continue;
        recurringCustomers.add(customer);
        const typicalDay = median(recent.map((entry) => Number(entry.booking_date.slice(8))));
        const amount = median(totals.values());
        for (const month of months.slice(1)) {
            const key = month.date.slice(0, 7);
            if (receiptMonths.has(`${customer}:${key}`)) continue;
            const day = Math.min(typicalDay, Number(month.date.slice(8)));
            add(`${key}-${String(day).padStart(2, '0')}`, amount, 'Регулярные поступления');
        }
    }

    const recurring = findRecurring({ ...data, transactions: history }).suggestions
        .filter((item) => item.steady_day && !['tax', 'transfer'].includes(item.category));
    const recurringPayees = new Set(recurring.map((item) => item.key));
    for (const item of recurring) {
        for (const month of months.slice(1)) {
            const key = month.date.slice(0, 7);
            if (knownMonths.has(`${item.key}:${key}`)) continue;
            const day = Math.min(Number(item.date.slice(8)), Number(month.date.slice(8)));
            const previousYear = `${Number(key.slice(0, 4)) - 1}${key.slice(4)}`;
            const seasonal = item.sources.find((source) => source.kind === 'payment' && source.date.startsWith(previousYear));
            add(`${key}-${String(day).padStart(2, '0')}`, -(seasonal?.amount_minor ?? item.amount_minor), 'Регулярные платежи');
        }
    }

    // Include zero-activity days in the average, using at most 12 complete weeks of bank history.
    const firstBooked = history.map((item) => item.booking_date).sort()[0];
    if (firstBooked) {
        const weeks = Math.min(12, Math.floor((start - time(firstBooked)) / (7 * dayMs)));
        if (weeks > 0) {
            const from = dateKey(start - weeks * 7 * dayMs);
            const average = Array.from({ length: 7 }, () => ({ sales: 0, purchases: 0 }));
            for (const item of history.filter((entry) => entry.booking_date >= from && entry.booking_date < today)) {
                const bucket = average[weekday(item.booking_date)];
                if (item.category === 'sales' && item.amount_minor > 0
                    && !invoicedCustomers.has(item.counterparty_id) && !recurringCustomers.has(item.counterparty_id)) {
                    bucket.sales += item.amount_minor;
                }
                const key = payeeKey(item);
                if (item.category === 'supplies' && item.amount_minor < 0 && !billedPayees.has(key) && !recurringPayees.has(key)) {
                    bucket.purchases += item.amount_minor;
                }
            }
            for (const date of days.keys()) {
                if (date === today) continue;
                const bucket = average[weekday(date)];
                add(date, Math.round(bucket.sales / weeks), 'Продажи по дням недели');
                add(date, Math.round(bucket.purchases / weeks), 'Закупки по дням недели');
            }
        }
    }

    let balance = position.balance.available_minor;
    let index = 0;
    for (const day of days.values()) {
        day.balance = balance += day.incoming - day.outgoing;
        const month = months[index];
        month.incoming += day.incoming;
        month.outgoing += day.outgoing;
        month.balance = balance;
        for (const [source, amount] of Object.entries(day.sources)) {
            month.sources[source] = (month.sources[source] ?? 0) + amount;
        }
        if (day.date === month.date) index++;
    }
    const daily = [...days.values()].slice(0, allDays ? days.size : 90);
    const low = daily.reduce((min, day) => day.balance < min.balance ? day : min);
    return { months, daily, low };
}
