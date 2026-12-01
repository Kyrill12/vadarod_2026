// Same rules as public/calendar.js, which Metro cannot import from outside the mobile folder.
const fromDateKey = (date) => new Date(`${date}T00:00:00Z`);
const toDateKey = (date) => date.toISOString().slice(0, 10);

export function addDays(date, days) {
    const result = fromDateKey(date);
    result.setUTCDate(result.getUTCDate() + days);
    return toDateKey(result);
}

export function moveMonth(date, months) {
    const result = fromDateKey(`${date.slice(0, 7)}-01`);
    result.setUTCMonth(result.getUTCMonth() + months);
    return toDateKey(result);
}

export const monthEnd = (date) => addDays(moveMonth(date, 1), -1);

export function monthDays(date) {
    const first = moveMonth(date, 0);
    const blanks = (fromDateKey(first).getUTCDay() + 6) % 7;
    const last = Number(monthEnd(date).slice(8));
    const cellCount = Math.ceil((blanks + last) / 7) * 7;
    return Array.from({ length: cellCount }, (_, cell) => {
        const day = cell - blanks;
        return day < 0 || day >= last ? null : addDays(first, day);
    });
}

export function calendarEvents(data) {
    const events = new Map();
    function add(date, event) {
        if (!events.has(date)) events.set(date, []);
        events.get(date).push(event);
    }

    for (const bill of data.bills) {
        if (bill.status !== 'open' && bill.status !== 'partially_paid') continue;
        add(bill.due_date, { type: 'due', title: bill.counterparty_name,
            amount: -(bill.amount_minor - bill.settled_minor), document: bill.document_ref,
            overdue: bill.due_date < data.company.business_date });
    }
    for (const receipt of data.receivables) {
        if (receipt.status !== 'expected' && receipt.status !== 'overdue') continue;
        add(receipt.expected_date, { type: 'expected', title: receipt.counterparty_name,
            amount: receipt.amount_minor, document: receipt.document_ref,
            overdue: receipt.status === 'overdue' || receipt.expected_date < data.company.business_date });
    }
    for (const entry of data.planned ?? []) {
        add(entry.date, { type: 'planned', title: entry.title, amount: -entry.amount_minor, document: null });
    }
    for (const transaction of data.transactions) {
        if (transaction.status !== 'booked') continue;
        add(transaction.booking_date, { type: 'booked', title: transaction.description,
            amount: transaction.amount_minor, document: transaction.document_ref });
    }
    return events;
}
