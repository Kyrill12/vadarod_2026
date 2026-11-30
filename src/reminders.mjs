import { addDays } from '../public/calendar.js';
import { formatMoney } from '../public/money.js';

export function reminderClock(timeZone, now = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23',
    }).formatToParts(now).map(({ type, value }) => [type, value]));
    const demoDate = process.env.FINPILOT_REMINDER_DATE;
    return { date: demoDate || `${parts.year}-${parts.month}-${parts.day}`, hour: demoDate ? 9 : Number(parts.hour) };
}

export function listReminders(bank, now = new Date()) {
    const { date, hour } = reminderClock(bank.company.time_zone, now);
    const tomorrow = addDays(date, 1);
    return bank.reminderEvents().map((event) => ({
        ...event,
        overdue: event.date < date || event.status === 'overdue',
        notify: hour >= 9 && event.date === tomorrow && event.status !== 'overdue',
    }));
}

export function notificationPayload(event) {
    const query = new URLSearchParams({ account: event.account_id });
    const pay = event.type === 'due';
    query.set(pay ? 'pay' : 'date', pay ? event.document_ref : event.date);
    return {
        title: pay ? 'ФинПилот · Скоро оплата' : 'ФинПилот · Ожидается поступление',
        body: `${event.counterparty_name} · ${formatMoney(event.amount_minor)} · ${event.date.split('-').reverse().join('.')}`,
        target: `/#${pay ? 'assistant' : 'calendar'}?${query}`,
        pay,
        tag: `finpilot-${event.type}-${event.event_id}-${event.date}`,
    };
}
