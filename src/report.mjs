// Statement export as CSV for Excel: a BOM so Cyrillic opens correctly, ";" as the Russian-locale separator,
// amounts as plain numbers with a decimal comma.
const categories = { sales: 'Продажи', rent: 'Аренда', payroll: 'Зарплата', supplies: 'Поставщики', logistics: 'Логистика', equipment: 'Оборудование',
    tax: 'Налоги', fee: 'Комиссия', interest: 'Проценты', transfer: 'Переводы' };
const statuses = { booked: 'Проведена', pending: 'В обработке', cancelled: 'Отменена' };
const cell = (value) => {
    const text = String(value ?? '');
    return /[";\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
};
const amount = (minor) => (minor / 100).toFixed(2).replace('.', ',');
const day = (date) => date.slice(0, 10).split('-').reverse().join('.');

export function statementReport(data, summary) {
    const account = data.accounts.find(({ id }) => id === data.accountId);
    const today = data.company.business_date;
    const lines = [
        ['Выписка по счёту', account.name],
        ['Компания', data.company.name],
        ['Номер счёта', account.number],
        ['Дата отчёта', day(today)],
        ['Доступный остаток, BYN', amount(account.available_balance_minor)],
        ['Заморожено, BYN', amount(account.held_minor)],
        ['Поступления за месяц, BYN', amount(summary.incoming)],
        ['Списания за месяц, BYN', amount(summary.outgoing)],
        ['К оплате, BYN', amount(summary.outstanding)],
        [],
        ['Дата', 'Описание', 'Контрагент', 'Категория', 'Документ', 'Сумма, BYN', 'Статус', 'Референс банка'],
        ...data.transactions.map((entry) => [day(entry.booking_date ?? entry.occurred_at), entry.description, entry.counterparty_name ?? 'Банк',
            categories[entry.category] ?? entry.category, entry.document_ref, amount(entry.amount_minor), statuses[entry.status] ?? entry.status,
            entry.bank_reference]),
    ];
    return {
        csv: `﻿${lines.map((line) => line.map(cell).join(';')).join('\r\n')}\r\n`,
        filename: `finpilot-${data.accountId}-${today}.csv`,
    };
}
