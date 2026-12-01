const monthsGenitive = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const monthsNominative = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

// Hermes has no guaranteed ru-BY locale data, so money is formatted by hand like public/money.js does.
export function formatMoney(minor) {
    const absolute = Math.abs(minor);
    const rubles = String(Math.floor(absolute / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    const kopecks = absolute % 100 ? `,${String(absolute % 100).padStart(2, '0')}` : '';
    return `${minor < 0 ? '−' : ''}${rubles}${kopecks} BYN`;
}

export const signedMoney = (minor) => `${minor > 0 ? '+' : '−'}${formatMoney(Math.abs(minor))}`;

export function dateLabel(date) {
    const [, month, day] = date.slice(0, 10).split('-').map(Number);
    return `${day} ${monthsGenitive[month - 1]}`;
}

export function monthTitle(date) {
    const [year, month] = date.split('-').map(Number);
    return `${monthsNominative[month - 1]} ${year}`;
}

export const categories = { sales: 'Продажи', rent: 'Аренда', payroll: 'Зарплата', supplies: 'Поставщики', logistics: 'Логистика', equipment: 'Оборудование', tax: 'Налоги', fee: 'Комиссия', interest: 'Проценты', transfer: 'Переводы' };
export const orderStatuses = { draft: 'Черновик', scheduled: 'Запланирован', submitted: 'Отправлен', booked: 'Проведён', failed: 'Банк отклонил', cancelled: 'Отменён' };
export const unpaid = (bill) => bill.status === 'open' || bill.status === 'partially_paid';

// "1 500,50" or "1500.5" in rubles → kopecks; null if it is not a positive amount.
export function parseAmount(text) {
    const value = String(text).replace(/[\s ]/g, '').replace(',', '.');
    if (!/^\d+(\.\d{1,2})?$/.test(value)) return null;
    const minor = Math.round(Number(value) * 100);
    return minor > 0 && Number.isSafeInteger(minor) ? minor : null;
}

// BY13FINP3012… shown in groups of four, as banks print it.
export const accountNumber = (number) => (number ?? '').replace(/(.{4})(?=.)/g, '$1 ');

// "05.12.2026" → "2026-12-05"; null if the date does not exist.
export function parseDate(text) {
    const match = String(text).trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    if (!match) return null;
    const iso = `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
    const date = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

export const shortDate = (iso) => iso.slice(0, 10).split('-').reverse().join('.');
