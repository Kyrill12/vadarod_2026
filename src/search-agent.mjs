import { dateText, signedMoney } from './finance-agent.mjs';

const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е').replaceAll('«', '').replaceAll('»', '').trim();
const stem = (word) => word.slice(0, Math.max(4, word.length - 2));
const commonWords = new Set(['демо', 'проект', 'условный', 'получатель', 'зарплатный']);
const months = ['январ', 'феврал', 'март', 'апрел', 'ма[йея]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const categoryWords = { rent: 'аренд', payroll: 'зарплат', supplies: 'поставщик|материал|фурнитур', logistics: 'логистик|доставк',
    tax: 'налог', sales: 'выручк|продаж', fee: 'комисси|обслуживан' };
const categoryNames = { rent: 'аренда', payroll: 'зарплата', supplies: 'поставщики', logistics: 'логистика', tax: 'налоги', sales: 'продажи', fee: 'комиссия банка' };

// What the user asked for: a counterparty, a category, a month and a direction, each optional.
export function searchQuery(data, message) {
    const text = normalize(message);
    const words = text.split(/[^a-zа-я0-9-]+/u);
    const names = new Map(data.transactions.filter((entry) => entry.counterparty_id)
        .map((entry) => [entry.counterparty_id, entry.counterparty_name]));
    const counterparties = [...names].filter(([, name]) => normalize(name).split(/\s+/u)
        .some((word) => word.length >= 5 && !commonWords.has(word) && words.some((said) => said.startsWith(stem(word)))))
        .map(([id, name]) => ({ id, name }));
    const category = Object.keys(categoryWords).find((key) => new RegExp(categoryWords[key], 'u').test(text)) ?? null;
    const monthIndex = months.findIndex((month) => new RegExp(`(?:за|в)\\s+${month}`, 'u').test(text));
    const year = data.company.business_date.slice(0, 4);
    const month = monthIndex >= 0 ? `${year}-${String(monthIndex + 1).padStart(2, '0')}`
        : /прошл[а-я]*\s+месяц/u.test(text) ? previousMonth(data.company.business_date)
            : /(?:этот|этом|текущ[а-я]*)\s+месяц/u.test(text) ? data.company.business_date.slice(0, 7) : null;
    // "Платёж" alone says nothing about direction: a client pays us, we pay a supplier. Then the counterparty decides.
    const direction = /поступ|получ|нам\s+(?:за|пере)?(?:плат|перев)|(?:за|пере)?(?:платил|перевел)[аи]?\s+нам|(?:^|\s)от\s|пришл|выручк|продаж/u.test(text) ? 'in'
        : /списан|расход|(?:мы|я)\s+(?:за|о)?плат|(?:мы|я)\s+перев|(?:^|\s)(?:кому|поставщик)/u.test(text) ? 'out'
            : !counterparties.length && /плат|перевод|оплат/u.test(text) ? 'out' : null;
    return { counterparties, category, month, direction, latestOnly: /последн|когда/u.test(text) };
}

function previousMonth(date) {
    const day = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
    day.setUTCMonth(day.getUTCMonth() - 1);
    return day.toISOString().slice(0, 7);
}

const monthLabel = (month) => new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));

export function describeQuery(query) {
    return [
        query.counterparties.length ? `контрагент: ${query.counterparties.map(({ name }) => name).join(', ')}` : null,
        query.category ? `категория: ${categoryNames[query.category]}` : null,
        query.month ? `период: ${monthLabel(query.month)}` : 'период: вся выписка',
        query.direction ? (query.direction === 'in' ? 'только поступления' : 'только списания') : null,
    ].filter(Boolean).join('; ');
}

export const searchAgent = {
    // Filters the statement by every clue the user gave and returns the matches, newest first.
    find(data, query) {
        return data.transactions.filter((entry) => entry.status === 'booked'
            && (!query.counterparties.length || query.counterparties.some(({ id }) => id === entry.counterparty_id))
            && (!query.category || entry.category === query.category)
            && (!query.month || (entry.booking_date ?? '').startsWith(query.month))
            && (!query.direction || (query.direction === 'in' ? entry.amount_minor > 0 : entry.amount_minor < 0)));
    },
    line(entry) {
        return `${dateText(entry.booking_date)} · ${signedMoney(entry.amount_minor)} · ${entry.counterparty_name ?? 'Банк'} · ` +
            `«${entry.description}»${entry.document_ref ? ` · документ ${entry.document_ref}` : ''}`;
    },
    card(entries, title) {
        return {
            lead: 'Нашёл в выписке банка:', title,
            items: entries.map((entry) => ({ title: entry.description, subtitle: `${entry.counterparty_name ?? 'Банк'} · ${dateText(entry.booking_date)}` +
                `${entry.document_ref ? ` · ${entry.document_ref}` : ''}`, amount: signedMoney(entry.amount_minor),
                tone: entry.amount_minor > 0 ? 'positive' : null })),
            notes: [{ tone: 'info', text: 'Источник: выписка по счёту (bank_transactions), только проведённые операции.' }],
        };
    },
    // When nothing matches, suggests the nearest searches that do return something.
    alternatives(data, query) {
        const tips = [];
        if (query.month) {
            const without = this.find(data, { ...query, month: null });
            if (without.length) tips.push(`без ограничения по периоду есть ${without.length} операц., последняя ${dateText(without[0].booking_date)}`);
        }
        if (query.category || query.direction) {
            const loose = this.find(data, { ...query, category: null, direction: null });
            if (loose.length && (query.counterparties.length || query.month)) tips.push(`без фильтра по категории и направлению найдено ${loose.length} операц.`);
        }
        const known = [...new Set(data.transactions.map(({ counterparty_name }) => counterparty_name).filter(Boolean))];
        if (!query.counterparties.length || !tips.length) tips.push(`в выписке есть контрагенты: ${known.join(', ')}`);
        return tips;
    },
};
