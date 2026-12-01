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

export const categories = { sales: 'Продажи', rent: 'Аренда', payroll: 'Зарплата', supplies: 'Поставщики', logistics: 'Логистика', equipment: 'Оборудование', tax: 'Налоги', fee: 'Комиссия', interest: 'Проценты' };
export const orderStatuses = { draft: 'Черновик', scheduled: 'Запланирован', submitted: 'Отправлен', booked: 'Проведён', failed: 'Банк отклонил', cancelled: 'Отменён' };
export const unpaid = (bill) => bill.status === 'open' || bill.status === 'partially_paid';
