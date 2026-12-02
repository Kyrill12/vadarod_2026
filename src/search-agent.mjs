import { formatMoney } from '../public/money.js';
import { dateText, signedMoney } from './finance-agent.mjs';

const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е').replaceAll('«', '').replaceAll('»', '').trim();
const stem = (word) => word.slice(0, Math.max(4, word.length - 2));
const commonWords = new Set(['демо', 'проект', 'условный', 'получатель', 'зарплатный']);
const months = ['январ', 'феврал', 'март', 'апрел', 'ма[йея]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];
const categoryWords = { rent: 'аренд', payroll: 'зарплат', supplies: 'поставщик|материал|фурнитур', logistics: 'логистик|доставк',
    tax: 'налог', sales: 'выручк|продаж', fee: 'комисси|обслуживан', equipment: 'оборудован', interest: 'процент' };
const categoryNames = { rent: 'аренда', payroll: 'зарплата', supplies: 'поставщики', logistics: 'логистика', tax: 'налоги',
    sales: 'продажи', fee: 'комиссия банка', equipment: 'оборудование', interest: 'проценты' };
export const searchCategory = (text) => Object.keys(categoryWords).find((key) => new RegExp(categoryWords[key], 'u').test(text)) ?? null;

// An amount needs a currency word, so a date or a document number is never read as one.
const amountPattern = /(?:^|\s)(\d{1,3}(?:[   ]\d{3})+|\d+)(?:[,.](\d{1,2}))?\s*(тысяч[а-я]*|тыс\.?|byn|br|руб[а-я]*)(?=$|[\s.,!?])/u;
const genitive = ['январ', 'феврал', 'март', 'апрел', 'ма[йя]', 'июн', 'июл', 'август', 'сентябр', 'октябр', 'ноябр', 'декабр'];

function amountOf(text) {
    const found = text.match(amountPattern);
    if (!found) return null;
    const minor = Math.round(Number(`${found[1].replace(/\s/g, '')}.${found[2] ?? '0'}`) * (found[3].startsWith('тыс') ? 100_000 : 100));
    return minor > 0 ? minor : null;
}

const moneyNumber = String.raw`\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+`;
const amountValue = String.raw`(?:${moneyNumber})(?:[,.]\d{1,2})?`;
const moneyUnit = String.raw`(?:тысяч[а-я]*|тыс\.?)(?:\s+(?:byn|руб[а-я]*))?|byn|br|руб[а-я]*`;
const moneyRange = new RegExp(String.raw`(?:^|\s)от\s+(${amountValue})\s*(${moneyUnit})?\s+до\s+(${amountValue})\s*(${moneyUnit})(?=$|[\s.,!?])`, 'u');
const moneyLimit = new RegExp(String.raw`(?:^|\s)(не\s+менее|не\s+более|свыше|более|меньше|дороже|дешевле|от|до)\s+(${amountValue})\s*(${moneyUnit})(?=$|[\s.,!?])`, 'u');
const toMinor = (value, unit) => Math.round(Number(value.replace(/\s/gu, '').replace(',', '.')) * (unit.startsWith('тыс') ? 100_000 : 100));

export function readAmountFilter(text) {
    const range = text.match(moneyRange);
    if (range) {
        const [phrase, start, unit, end, endUnit] = range;
        const min = toMinor(start, unit ?? endUnit);
        const max = toMinor(end, endUnit);
        return { phrase, min, max, valid: Number.isSafeInteger(min) && Number.isSafeInteger(max) && min <= max };
    }
    const limit = text.match(moneyLimit);
    if (!limit) return null;
    const [phrase, operator, value, unit] = limit;
    const minor = toMinor(value, unit);
    const min = /^(?:от|не\s+менее)$/u.test(operator) ? minor : /^(?:свыше|более|дороже)$/u.test(operator) ? minor + 1 : null;
    const max = /^(?:до|не\s+более)$/u.test(operator) ? minor : /^(?:меньше|дешевле)$/u.test(operator) ? minor - 1 : null;
    return { phrase, min, max, valid: Number.isSafeInteger(minor) && Number.isSafeInteger(min ?? max) };
}

export function matchesAmount(amount, filter) {
    return !filter || (filter.valid && (filter.min == null || Math.abs(amount) >= filter.min)
        && (filter.max == null || Math.abs(amount) <= filter.max));
}

export const splitExclusion = (text) => text.split(/\s+(?:кроме|исключая|за вычетом)\s+/u);
export function excludedCategory(text) {
    return Object.keys(categoryWords).find((key) => new RegExp(`^(?:${categoryWords[key]})[а-я]*[.!?]*$`, 'u').test(text)) ?? null;
}

// "5 ноября", "05.11" or "05.11.2026"; without a year it is the latest such day up to the bank date.
function dayOf(text, today) {
    const named = text.match(new RegExp(`(?:^|\\s)(\\d{1,2})\\s+(${genitive.join('|')})[а-я]*`, 'u'));
    const numeric = text.match(/(?:^|\s)(\d{1,2})\.(\d{1,2})(?:\.(\d{4}))?(?=$|[\s,!?]|\.(?:\s|$))/u);
    let day, month, year;
    if (named) [day, month] = [Number(named[1]), genitive.findIndex((stem) => new RegExp(`^${stem}`, 'u').test(named[2])) + 1];
    else if (numeric) [day, month, year] = [Number(numeric[1]), Number(numeric[2]), numeric[3] && Number(numeric[3])];
    else return null;
    if (!month || month > 12 || day < 1 || day > 31) return null;
    const pad = (value) => String(value).padStart(2, '0');
    let date = `${year ?? today.slice(0, 4)}-${pad(month)}-${pad(day)}`;
    if (!year && date > today) date = `${Number(today.slice(0, 4)) - 1}-${pad(month)}-${pad(day)}`;
    return Number.isNaN(Date.parse(`${date}T00:00:00Z`)) ? null : date;
}

// What the user asked for: a counterparty, a category, a month or a day, an amount, a document and a direction, each optional.
export function searchQuery(data, message) {
    const [positive, exclusion] = splitExclusion(message);
    const raw = normalize(positive);
    const amountFilter = readAmountFilter(raw);
    const text = amountFilter ? raw.replace(amountFilter.phrase, ' ') : raw;
    const words = text.split(/[^a-zа-я0-9-]+/u);
    const documentRef = text.match(/(?:^|[\s«"(])([a-z]+-\d+(?:-\d+)?)(?=$|[\s»".,!?)])/u)?.[1].toUpperCase() ?? null;
    const amountMinor = amountOf(text);
    const day = dayOf(text, data.company.business_date);
    const names = new Map(data.transactions.filter((entry) => entry.counterparty_id)
        .map((entry) => [entry.counterparty_id, entry.counterparty_name]));
    const counterparties = [...names].filter(([, name]) => normalize(name).split(/\s+/u)
        .some((word) => word.length >= 5 && !commonWords.has(word) && words.some((said) => said.startsWith(stem(word)))))
        .map(([id, name]) => ({ id, name }));
    const category = searchCategory(text);
    const monthIndex = months.findIndex((month) => new RegExp(`(?:за|в)\\s+${month}`, 'u').test(text));
    const year = data.company.business_date.slice(0, 4);
    const month = day ? null : monthIndex >= 0 ? `${year}-${String(monthIndex + 1).padStart(2, '0')}`
        : /прошл[а-я]*\s+месяц/u.test(text) ? previousMonth(data.company.business_date)
            : /(?:этот|этом|текущ[а-я]*)\s+месяц/u.test(text) ? data.company.business_date.slice(0, 7) : null;
    // "Платёж" alone says nothing about direction: a client pays us, we pay a supplier. Then the counterparty decides,
    // and so do a document number or an amount: they point at one operation whichever way it went.
    // "От" before a date ("платёж от 5 ноября") is the date, not a payer.
    const fromPayer = /(?:^|\s)от\s+(?!\d)/u.test(text);
    const direction = /поступ|получ|нам\s+(?:за|пере)?(?:плат|перев)|(?:за|пере)?(?:платил|перевел)[аи]?\s+нам|пришл|выручк|продаж/u.test(text) || fromPayer ? 'in'
        : /списан|расход|(?:мы|я)\s+(?:за|о)?плат|(?:мы|я)\s+перев|(?:^|\s)(?:кому|поставщик)/u.test(text) ? 'out'
            : !counterparties.length && !documentRef && !amountMinor && /плат|перевод|оплат/u.test(text) ? 'out' : null;
    // A capitalised name that matches no counterparty ("Демо Космос") must not widen the search to everything.
    const unknownName = counterparties.length ? null : positive.trim().split(/\s+/u).slice(1)
        .map((word) => word.replace(/[«»"'.,!?()]/gu, ''))
        .filter((word) => /^[А-ЯЁA-Z][а-яёa-z]{2,}$/u.test(word) && !commonWords.has(normalize(word))
            && !new RegExp(`^(?:${genitive.join('|')}|${Object.values(categoryWords).join('|')})`, 'u').test(normalize(word)))
        .join(' ') || null;
    return { counterparties, category, month, day, amountMinor, amountFilter, excludeCategory: exclusion && excludedCategory(normalize(exclusion)),
        documentRef, direction, unknownName, latestOnly: /последн[а-я]*\s+(?:платеж|перевод|оплат|поступлен|операци|списани)|когда/u.test(text) };
}

// Something to look for: without any of these the search would just dump the statement.
export const hasClues = (query) => Boolean(query.counterparties.length || query.category || query.month || query.day || query.from
    || query.amountMinor || query.amountFilter || query.excludeCategory || query.documentRef || query.direction);

function previousMonth(date) {
    const day = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
    day.setUTCMonth(day.getUTCMonth() - 1);
    return day.toISOString().slice(0, 7);
}

const monthLabel = (month) => new Intl.DateTimeFormat('ru-RU', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    .format(new Date(`${month}-01T00:00:00Z`));

export function describeQuery(query) {
    return [
        query.counterparties.length ? `контрагент: ${query.counterparties.map(({ name }) => name).join(', ')}`
            : query.unknownName ? `контрагент: ${query.unknownName} (нет в выписке)` : null,
        query.category ? `категория: ${categoryNames[query.category]}` : null,
        query.documentRef ? `документ: ${query.documentRef}` : null,
        query.amountMinor ? `сумма: ${formatMoney(query.amountMinor)}` : null,
        query.amountFilter ? `сумма: ${query.amountFilter.phrase.trim()}` : null,
        query.excludeCategory ? `без категории «${categoryNames[query.excludeCategory]}»` : null,
        query.from ? `период: с ${dateText(query.from)} по ${dateText(query.to)}`
            : query.day ? `дата: ${dateText(query.day)}` : query.month ? `период: ${monthLabel(query.month)}` : 'период: вся выписка',
        query.direction ? (query.direction === 'in' ? 'только поступления' : 'только списания') : null,
    ].filter(Boolean).join('; ');
}

export const searchAgent = {
    // Filters the statement by every clue the user gave and returns the matches, newest first.
    find(data, query) {
        return data.transactions.filter((entry) => entry.status === 'booked'
            && (!query.counterparties.length || query.counterparties.some(({ id }) => id === entry.counterparty_id))
            && (!query.category || entry.category === query.category)
            && entry.category !== query.excludeCategory
            && (!query.month || (entry.booking_date ?? '').startsWith(query.month))
            && (!query.day || entry.booking_date === query.day)
            && (!query.from || (entry.booking_date >= query.from && entry.booking_date <= query.to))
            && (!query.amountMinor || Math.abs(entry.amount_minor) === query.amountMinor)
            && matchesAmount(entry.amount_minor, query.amountFilter)
            && (!query.documentRef || (entry.document_ref ?? '').toUpperCase() === query.documentRef)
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
        for (const [key, what] of [['documentRef', 'номера документа'], ['amountMinor', 'суммы'], ['day', 'даты']]) {
            if (!query[key]) continue;
            const without = this.find(data, { ...query, [key]: null });
            if (without.length) tips.push(`без ${what} есть ${without.length} операц., последняя: ${this.line(without[0])}`);
        }
        if (query.amountMinor) {
            const near = this.find(data, { ...query, amountMinor: null, day: null, month: null })
                .filter(({ amount_minor }) => Math.abs(Math.abs(amount_minor) - query.amountMinor) <= query.amountMinor * 0.1);
            if (near.length) tips.push(`близкие суммы: ${near.slice(0, 3).map((entry) => this.line(entry)).join('; ')}`);
        }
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
