import { formatMoney } from '../public/money.js';
import { cashForecast } from './cash-forecast.mjs';
import { readPurchaseReserve } from './purchase-scenario.mjs';
import { dateText, financeAgent, signedMoney } from './finance-agent.mjs';
import { excludedCategory, matchesAmount, readAmountFilter, searchCategory, searchQuery, splitExclusion } from './search-agent.mjs';

const sum = (items, field = 'amount_minor') => items.reduce((total, item) => total + item[field], 0);
const open = (bill) => ['open', 'partially_paid'].includes(bill.status);
const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е');
const shift = (date, days) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const months = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const period = /(?:за|в)\s+(?:прошл[а-я]*\s+месяц[а-я]*|этот месяц|этом месяце|текущ[а-я]*\s+месяц[а-я]*|январ[а-я]*|феврал[а-я]*|март[а-я]*|апрел[а-я]*|ма[йея]|июн[а-я]*|июл[а-я]*|август[а-я]*|сентябр[а-я]*|октябр[а-я]*|ноябр[а-я]*|декабр[а-я]*)(?:\s+\d{4})?|(?:за\s+)?последн[а-я]*\s+\d+\s+дн[а-я]*|(?:(?:за|на)\s+)?(?:прошл[а-я]*|эт[ауой]|следующ[а-я]*)\s+недел[а-я]*|сегодня|вчера|завтра/u;
const horizon = /(?:до|на|к)\s+(?:конц[ау]\s+(?:(?:этого\s+)?месяц[а-я]*|(?:этой\s+)?недел[а-я]*)|зарплат[а-я]*|завтра|послезавтра|сегодня|(?:\d{4}-\d{2}-\d{2}|\d{1,2}(?:\.\d{1,2}(?:\.\d{4})?|\s+[а-я]+)(?:\s+\d{4})?))/u;
const delay = /(?:задерж|опозда|перенес|позже)/u;
const upcomingDays = /(?:ближайш[а-я]*|следующ[а-я]*)\s+(?:(\d{1,3})\s+дн[а-я]*|дни)(?![а-я])/u;
const quarter = /(?:за|в)\s+(?:прошл[а-я]*|этот|этом|текущ[а-я]*)\s+квартал[а-я]*/u;
const dateRange = /(?:^|\s)с\s+(\d{4}-\d{2}-\d{2})\s+по\s+(\d{4}-\d{2}-\d{2})(?![\d-])/u;
const validDateRange = (start, end) => start <= end && [start, end].every((date) => {
    const parsed = new Date(date);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
});
const readPeriod = (text) => text.match(dateRange)?.[0].trim() ?? text.match(quarter)?.[0] ?? text.match(period)?.[0];
const filteredActions = new Set(['search', 'aggregate', 'due_list']);
const reference = /[a-z][a-z\d]*(?:-[a-z\d]+)+/iu;
export function documentReferenceReply(text) {
    const value = text.trim().replace(/^(?:(?:номер|документ|счет)\s+|№\s*)+/u, '').replace(/[.!?]+$/u, '').trim();
    return /^(?=[a-zа-я\d/-]*\d)[a-zа-я\d][a-zа-я\d/-]{0,39}$/iu.test(value) ? value.toUpperCase() : null;
}
const all = /по всем счетам|на всех счетах|всего на счетах|у компании/u;
const categoryLabels = { sales: 'Продажи', rent: 'Аренда', payroll: 'Зарплата', supplies: 'Закупки', logistics: 'Логистика',
    equipment: 'Оборудование', tax: 'Налоги', fee: 'Комиссии', interest: 'Проценты', transfer: 'Переводы' };
const minimum = /сам[а-я]*\s+низк|минимальн|какой\s+минимум|в какой день он будет/u;
const namedAccount = /(?:^|\s)(?:на|по|для)\s+(основн|резервн)[а-я]*(?:\s+(?:расчетн[а-я]*\s+)?счет[а-я]*(?![а-я])|(?=\s*(?:$|[?!.;,])))/u;
export const readAccountScope = (text) => text.match(namedAccount)?.[1];
export const accountScopedActions = new Set(['balance', 'all_balances', 'free', 'history', 'search', 'summary',
    'aggregate', 'projection', 'purchase_budget', 'forecast', 'tax', 'document_status', 'bills', 'receivables', 'due_list', 'scheduled']);

export const readSlots = {
    goal: 'Уточните, что проверить: выписку, ожидаемое поступление, остаток, прогноз или статус документа?',
    account: 'Какой именно счёт использовать? Уточните «основной» или «резервный».',
    period: 'За какой период показать данные? Например, «за октябрь» или «за последние 7 дней».',
    date: 'На какую дату нужен прогноз? Например, «на 15 декабря».',
    document: 'Какой документ проверить? Пришлите его номер.',
    category: 'Какую категорию операций использовать? Например, «аренда» или «логистика».',
    filter: 'Что искать в выписке: контрагента, категорию, дату, точную сумму или номер документа?',
};

export function readClarification(slot, base, reply) {
    return { action: 'clarify_read', slot, base, reply: reply ?? readSlots[slot] };
}

export function askReadClarification(trace, { slot, base, reply }) {
    trace.pending = { kind: 'read', slot, base };
    trace.reason = 'для ответа нужно уточнение.';
    return { reply };
}

export function fillReadClarification({ slot, base }, text) {
    if (slot === 'document') {
        const ref = documentReferenceReply(text);
        return ref ? { action: 'document_status', accountScope: base?.accountScope, ref } : null;
    }
    if (slot === 'account' && base) {
        if (/^(?:по )?всем(?: счетам)?[!.?]*$/u.test(text)) {
            if (['balance', 'all_balances'].includes(base.action)) return { action: 'all_balances' };
            if (base.action === 'aggregate') return { ...base, all: true, accountScope: undefined };
            return null;
        }
        const accountScope = readAccountScope(text) ?? readAccountScope(`на ${text}`);
        return accountScope ? { ...base, accountScope, all: false } : null;
    }
    if (slot === 'period' || slot === 'date') {
        const short = text.replace(/[?.!]+$/u, '').trim();
        const when = readPeriod(short) ?? readPeriod(`за ${short}`);
        const until = short.match(horizon)?.[0] ?? `на ${short}`.match(horizon)?.[0];
        if (slot === 'date') return until ? { ...base, action: ['purchase_budget', 'forecast'].includes(base?.action) ? base.action : 'projection', until, tax: false } : null;
        if (!when) return null;
        if (base?.action === 'aggregate') return { ...base, when };
        if (base?.action === 'due_list') return { ...base, when, until: null };
        if (['bills', 'receivables'].includes(base?.action)) return { ...base, action: 'due_list', incoming: base.action === 'receivables', when };
        if (base?.action === 'summary') return { ...base, action: 'aggregate', direction: 'both', text: '', when };
        return { ...base, action: 'search', followPeriod: when };
    }
    if (slot === 'category') {
        const category = searchCategory(text);
        return category && base?.action === 'aggregate' ? { ...base, category, text } : null;
    }
    if (slot === 'filter') return { ...base, action: 'search', baseMessage: `${base?.baseMessage ?? 'найди'} ${text}` };
    const goal = text.replace(/^(?:покажи\s+|давай\s+)/u, '').replace(/[?.!\s]+$/u, '');
    if (/^(?:баланс|остаток|доступные деньги)$/u.test(goal)) return { action: 'balance', accountScope: base?.accountScope };
    if (/^прогноз$/u.test(goal)) return readClarification('date', { action: 'projection', accountScope: base?.accountScope });
    if (/^(?:выписку|выписка|операции)$/u.test(goal)) return readClarification('filter', { action: 'search', accountScope: base?.accountScope });
    if (/^статус(?:\s+(?:документа|платежа))?$/u.test(goal)) return readClarification('document', base);
    if (/^(?:ожидаемые поступления|поступление|должники)$/u.test(goal)) return { action: 'receivables', accountScope: base?.accountScope };
    return null;
}

export function unresolvedQualifier(text, intent, continued) {
    const action = intent?.action;
    if (action && !accountScopedActions.has(action)) return null;
    if (/(?:на|по|для)\s+(?:(?:валютн|рублев|втор|друг|отдельн)[а-я]*\s+счет|счет[а-я]*\s+(?:№\s*)?\d)/u.test(text)) {
        return readClarification('account', intent);
    }
    if (/[₽€$£¥]|\b(?:usd|eur|rub|rur|gbp|pln|kzt)\b|доллар|евро|российск[а-я]*\s+руб/u.test(text)) {
        return readClarification('goal', null, 'Выписка и расчёты по демо-счетам доступны в BYN. Уточните, что показать в BYN.');
    }
    const dates = text.match(dateRange);
    const periodText = filteredActions.has(action) ? text.replace(quarter, ' ').replace(dateRange, ' ') : text;
    if (dates && !validDateRange(dates[1], dates[2])) {
        return readClarification('period', intent, 'Уточните даты начала и конца периода и укажите их по порядку.');
    }
    if (/(?:за|в)\s+(?:(?:этот|прошл[а-я]*|текущ[а-я]*|[1-4][-й]*)\s+)?(?:квартал|полугоди|год)|с\s+\d{1,4}[^?]*?\s+по\s+\d|за\s+(?:(?:последние|прошедшие)\s+)?\d+\s+(?:недел|месяц|лет)/u.test(periodText)) {
        return readClarification('period', intent, 'Не смог применить указанный период. Уточните конкретный месяц или число последних дней.');
    }
    const [positive, exclusion, extra] = splitExclusion(text);
    const amountFilter = readAmountFilter(positive);
    if (amountFilter && (!amountFilter.valid || !filteredActions.has(action) || readAmountFilter(positive.replace(amountFilter.phrase, ' ')))) {
        return readClarification('filter', { action: 'search', accountScope: intent?.accountScope }, 'Уточните запрос по диапазону суммы. Например, «найди операции от 10 000 до 20 000 BYN».');
    }
    if (exclusion !== undefined && (extra !== undefined || !excludedCategory(exclusion.trim()) || !filteredActions.has(action))) {
        return readClarification('filter', { action: 'search', accountScope: intent?.accountScope }, 'Не смог применить указанное исключение. Уточните, какую категорию или какие операции показать.');
    }
    if (!continued && ['balance', 'all_balances', 'free', 'forecast', 'scheduled', 'tax', 'summary'].includes(action) && (period.test(text) || horizon.test(text))
        && !(action === 'forecast' && (intent.until || intent.when))) {
        return readClarification('goal', intent, 'Вижу, что вы указали срок или период. Уточните, что нужно за это время: операции, остаток на дату или прогноз.');
    }
    if (!continued && ['balance', 'free', 'history', 'summary', 'receivables', 'bills', 'forecast'].includes(action)
        && (reference.test(text) || /(?:^|\s)(?:по нему|по ней|по ним|из этих|из них|именно оно|этот платеж|эту операцию)(?![а-я])/u.test(text))) {
        return readClarification('document', intent, 'Уточните, о каком документе или операции речь. Можно указать номер документа.');
    }
    if (!action && /^(?:а\s+|теперь\s+|только\s+|точнее[,\s]+|ой[,\s]+)/u.test(text)) {
        return readClarification('goal', null, 'Похоже, это уточнение к предыдущему ответу. Что именно изменить: счёт, период, категорию или документ?');
    }
    return null;
}

function financeRefinement(text) {
    const short = text.replace(/^(?:(?:а|и|тогда|теперь|ой|точнее|лучше|только)[,\s]+)+/u, '').replace(/[?!.]+$/u, '').trim();
    const comparison = /^сравни\s+(?:с|за)\s+/u.test(short);
    const plainPeriod = short.replace(/^сравни с\s/u, 'за ');
    const when = readPeriod(plainPeriod) ?? plainPeriod.match(upcomingDays)?.[0]
        ?? (months.some((month) => short === month || short === month.slice(0, -1)) ? `за ${short}` : null);
    const until = short.match(horizon)?.[0];
    return {
        short, when, until, comparison,
        periodOnly: when === short || when === `за ${short}` || when && short === `на ${when}`,
        deadlineOnly: until === short || /^(?:вместо этого )?(?:до|к|на)\s/u.test(short) && Boolean(until),
        allAccounts: /^(?:по|на) всем/u.test(short) && all.test(short),
    };
}

export function financeTopic(intent) {
    if (['aggregate', 'summary'].includes(intent.action)) return 'analytics';
    if (['projection', 'forecast'].includes(intent.action)) return 'forecast';
    if (intent.action === 'due_list') return intent.incoming ? 'receivables' : 'bills';
    if (['document_status', 'receivables', 'bills', 'tax', 'search', 'what_if', 'purchase_budget'].includes(intent.action)) return intent.action;
    if (['balance', 'all_balances'].includes(intent.action)) return 'balance';
    return null;
}

export function resumeFinance(topics, text) {
    const request = text.match(/^верн[её]мся\s+к\s+([^,.!?]+)(?:[,;.!?]+\s*(.*))?$/u);
    if (!request) return null;
    const [, subject, followUp] = request;
    const category = searchCategory(subject);
    const topic = /налог/u.test(subject) ? 'tax' : /прогноз/u.test(subject) ? 'forecast'
        : /покупк/u.test(subject) ? 'what_if' : /должник|поступлен/u.test(subject) ? 'receivables'
            : /расход|сводк|аналитик|оборот/u.test(subject) ? 'analytics' : /выписк|поиск/u.test(subject) ? 'search'
                : /баланс|остат/u.test(subject) ? 'balance' : category ? 'analytics' : null;
    return topic ? { previous: topics.get(category && topic === 'analytics' ? `${topic}:${category}` : topic), followUp } : null;
}

export function readPurchaseBudget(text) {
    const spending = /покуп|купить|(?:по)?трат|(?:внепланов|разов)[а-я]*\s+(?:расход|платеж)/u;
    const capacity = /максим|предел|потолок|допустим|по карману|позвол|позвать|безопасно|сколько.*(?:могу|можно)|(?:могу|можно).*(?:сколько|какую сумму)/u;
    if (!spending.test(text) || !capacity.test(text) || !/сколько|как(?:ая|ой|ое|ую|ие)|сумм|лимит|предел|потолок|максимум/u.test(text)) return null;
    const until = text.match(horizon)?.[0];
    const purchaseDay = /(?:^|\s)(послезавтра|завтра|сегодня)(?![а-я])/u;
    const timingText = until ? text.replace(until, ' ') : text;
    const timing = timingText.match(purchaseDay)?.[1];
    const when = readPeriod(timingText.replace(purchaseDay, ' ').replace(/в\s+это\s+месяц/u, 'в этом месяце')) ?? text.match(upcomingDays)?.[0];
    return { action: 'purchase_budget', when, until, timing, reserveMinor: readPurchaseReserve(text) };
}

export function readFinanceIntent(original) {
    const [positive, exclusion] = splitExclusion(original);
    const amountFilter = readAmountFilter(positive);
    const text = amountFilter ? positive.replace(amountFilter.phrase, ' ') : positive;
    const when = readPeriod(text);
    const until = text.match(horizon)?.[0];
    const dueWhen = when ?? text.match(upcomingDays)?.[0];
    const ref = text.match(reference)?.[0]?.toUpperCase()
        ?? documentReferenceReply(text.match(/(?:документ[а-я]*|счет[а-я]*|номер)\s+((?:№\s*)?[a-zа-я\d/-]+)\s*[?.!]*$/u)?.[1] ?? '');
    if (ref && /оплачен|статус|что с|где|прош[её]л/u.test(text)) return { action: 'document_status', ref };
    if (/статус\s+(?:(?:этого|того)\s+)?(?:документ|платеж)|(?:оплачен|прошел|проведен)[а-я]*\s+(?:ли\s+)?(?:этот\s+)?(?:документ|платеж|счет)/u.test(text)) {
        return { action: 'document_status', ref: null };
    }
    if (/налог/u.test(text)) {
        if (/заплатил|оплатил|уплатил|потратил|расход|сколько\s+ушло/u.test(text) && /сколько|сумм|итог|расход/u.test(text)) {
            return { action: 'aggregate', text, when, direction: 'out', category: 'tax', all: all.test(text) };
        }
        if (/^(?:найди|поиск)|(?:операци|платеж)[а-я]*\s+за\s/u.test(text) && when) return null;
        if (delay.test(text)) return { action: 'projection', tax: true, delayText: text, until };
        if (/хват|покры|отлож|копил|остат|не хватает|резерв/u.test(text)) return { action: 'tax', coverage: true };
        return { action: 'tax' };
    }
    // "Хватит ли денег до …?" is a yes/no question: the forecast agent answers it with the reasons and assumptions.
    if (/хватит|хватает/u.test(text) && !delay.test(text) && !minimum.test(text)) return { action: 'forecast', until, when };
    if (/что\s+(?:будет|если)|а если|хватит|прогноз|остаток|денег|баланс|сколько\s+будет/u.test(text) &&
        (until || delay.test(text) || /самый низкий|минимальн|кассов[а-я]*\s+разрыв/u.test(text))) {
        return { action: 'projection', until, delayText: delay.test(text) ? text : null };
    }
    if (/сколько|какой|покажи|баланс|остаток/u.test(text) && all.test(text) && !/расход|поступ|списа|заплат|потрат/u.test(text)) return { action: 'all_balances' };
    if (/общ(?:ий|его|ем)\s+(?:доступный\s+)?(?:остаток|остатка|остатке|баланс)/u.test(text) && !/расход|поступ|списа|заплат|потрат/u.test(text)) {
        return { action: 'all_balances', focus: /удерж|заморож/u.test(text) ? 'held' : null };
    }
    if (/на каком (?:из )?счет[а-я]*\s+больше (?:доступн|денег|средств)/u.test(text)) {
        return { action: 'all_balances', focus: 'largest' };
    }
    if (/доступно|заморожено|удержано/u.test(text) && /сколько|покажи/u.test(text)) return { action: 'balance' };
    if (/автоплатеж|запланирован[а-я]*\s+платеж/u.test(text)) return { action: 'scheduled' };
    const dueFilters = { when: dueWhen, until, amountFilter, excludeCategory: excludedCategory(exclusion?.trim() ?? ''), overdue: /просроч/u.test(text) };
    if (/кто.*долж|от кого|ожида[а-я]*\s+поступ|кто.*(?:заплатит|просроч)/u.test(text) && (dueWhen || until || amountFilter || exclusion || dueFilters.overdue)) {
        return { action: 'due_list', incoming: true, ...dueFilters };
    }
    const upcomingPayments = dueWhen && upcomingDays.test(dueWhen) && /платеж|обязательств/u.test(text);
    const asksAboutBills = /к оплате|срок оплаты|что.*просроч|ближайш[а-я]*\s+платеж/u.test(text)
        || /что|какие|сколько/u.test(text) && /(?:нужно|надо|предстоит)\s+(?:оплатить|заплатить|перечислить)|что\s+(?:оплатить|заплатить)/u.test(text);
    const billCategory = asksAboutBills ? searchCategory(text) : null;
    if (upcomingPayments || asksAboutBills && (dueWhen || until || amountFilter || exclusion || dueFilters.overdue || billCategory)) {
        return { action: 'due_list', ...dueFilters, category: upcomingPayments ? searchCategory(text) : billCategory };
    }
    if (/когда|ближайш|срок/u.test(text) && !/оплатил|платил|прошл|списал/u.test(text)) {
        const category = /зарплат/u.test(text) ? 'payroll' : /аренд/u.test(text) ? 'rent' : null;
        if (category) return { action: 'due_list', category, when, until };
    }
    if ((when || amountFilter || exclusion) && /итоги|сводк|оборот|отчет/u.test(text)) return { action: 'aggregate', text: original, when, all: all.test(text), direction: 'both' };
    if (when && /выписк|истори[яию]|операци|транзакци/u.test(text)) return { action: 'search', followPeriod: when };
    if (!/^(?:найди|поиск)/u.test(text) && /расход|потрат|списал|ушло|заплатил|(?:сколько|итог).*поступ|выручк/u.test(text) &&
        (when || amountFilter || exclusion || searchCategory(text) || /сколько|больше всего|по категори|по контрагент|расход[а-я]*\s+на/u.test(text))) {
        return { action: 'aggregate', text: original, when, all: all.test(text), byCategory: /по категори/u.test(text),
            direction: /расход|потрат|списал|ушло|заплатил/u.test(text) ? 'out' : 'in' };
    }
    return null;
}

export function continueFinance(previous, text) {
    if (!previous) return null;
    const { intent, message, receiptIds, selectedReceipt } = previous;
    const { short, when, until, periodOnly, deadlineOnly, comparison, allAccounts } = financeRefinement(text);
    const accountScope = readAccountScope(short);
    if (intent.action === 'purchase_budget' && (periodOnly || deadlineOnly)) {
        return { ...intent, when: periodOnly ? when : null, until: deadlineOnly ? until : null };
    }
    const amountFilter = readAmountFilter(short);
    const exclusion = short.match(/^(?:кроме|исключая|за вычетом)\s+(.+)$/u)?.[1];
    const excludeCategory = exclusion && excludedCategory(exclusion);
    const openItems = ['bills', 'receivables'].includes(intent.action);
    if ((openItems || filteredActions.has(intent.action)) && (amountFilter?.valid && amountFilter.phrase.trim() === short || excludeCategory)) {
        return { ...intent, ...(openItems ? { action: 'due_list', incoming: intent.action === 'receivables' } : {}),
            baseMessage: intent.baseMessage ?? message,
            ...(excludeCategory ? { excludeCategory } : { amountFilter }) };
    }
    if (accountScope && /^(?:на|по|для)\s+(?:основн|резервн)[а-я]*(?:\s+(?:расчетн[а-я]*\s+)?счет[а-я]*)?$/u.test(short) && accountScopedActions.has(intent.action)) {
        return { ...intent, action: intent.action === 'all_balances' ? 'balance' : intent.action, accountScope, all: false };
    }
    if (['balance', 'all_balances'].includes(intent.action) && /^(?:сколько\s+)?(?:из них\s+)?(?:удержано|заморожено|банк удерживает)/u.test(short)) {
        return { ...intent, focus: 'held' };
    }
    if (receiptIds && /(?:поступлен|из этих|из них)/u.test(short) && /сам[а-я]*\s+(?:больш|крупн)|наибольш/u.test(short)) {
        return { action: 'due_list', incoming: true, receiptIds, largest: true, when: intent.when, until: intent.until };
    }
    if (/^если\s/u.test(short) && /(?:его|оно|этот платеж|это поступление)/u.test(short) && /задерж|не\s+(?:прид|поступ)|опозда/u.test(short)) {
        if (selectedReceipt) return { action: 'projection', receiptId: selectedReceipt, delayText: short, when: intent.when, until: intent.until };
        if (receiptIds) return { action: 'receipt_reference' };
    }
    if (periodOnly && intent.action === 'aggregate') return { ...intent, when, compare: null };
    if (intent.action === 'aggregate' && /^покажи\s+операци[а-я]*.*разниц/u.test(short) && intent.compare) {
        return { ...intent, showComparisonOperations: true };
    }
    if (intent.action === 'aggregate') {
        const categoryText = /^(?:опа аренде|apa den)$/u.test(short) ? 'аренда' : short.match(/^по\s+([а-я]+)$/u)?.[1];
        const category = categoryText && searchCategory(categoryText);
        if (category) return { ...intent, category, text: categoryText, amountFilter: intent.amountFilter ?? readAmountFilter(splitExclusion(intent.text)[0]),
            excludeCategory: intent.excludeCategory ?? excludedCategory(splitExclusion(intent.text)[1]?.trim() ?? ''), showComparisonOperations: false };
    }
    if (periodOnly && intent.action === 'summary') return { action: 'aggregate', text: message, when, direction: 'both' };
    if (intent.action === 'aggregate' && /^(?:покажи )?(?:по категори(?:ям|и)|по контрагентам)$/u.test(short)) {
        return { ...intent, byCategory: /категори/u.test(short) };
    }
    if (when && intent.action === 'aggregate' && intent.direction !== 'both' && comparison) {
        return { ...intent, compare: when, showComparisonOperations: false };
    }
    if (periodOnly && intent.action === 'search') return { ...intent, followPeriod: when, baseMessage: intent.baseMessage ?? message };
    if (allAccounts) {
        if (['balance', 'all_balances'].includes(intent.action)) return { action: 'all_balances' };
        if (intent.action === 'aggregate') return { ...intent, all: true, accountScope: undefined };
    }
    if (intent.action === 'document_status' && /^(?:он|она|оно|по нему|по ней|у него|у нее|когда|сколько)/u.test(short)) {
        if (/оплачен|остал|срок|до какого|сколько|когда/u.test(short)) return { ...intent,
            focus: /остал|сколько/u.test(short) ? 'remaining' : /срок|до какого|когда/u.test(short) ? 'deadline' : null };
    }
    if (['tax', 'projection', 'forecast'].includes(intent.action)) {
        const tax = intent.action === 'tax' || intent.tax;
        if (/^хватит(?:\s+(?:денег|на это))?$/u.test(short) && tax) return { action: 'tax', coverage: true };
        if (/^если\s/u.test(short) && delay.test(short)) return { action: 'projection', tax, until: intent.until, delayText: short };
        if (/^(?:покажи[, ]+)?что (?:еще )?(?:надо )?оплатить до (?:этой даты|него|тогда)/u.test(short)) {
            return { action: 'due_list', until: intent.until ?? (tax ? null : 'до конца месяца'), tax };
        }
        if (deadlineOnly) return { ...intent, action: intent.action === 'forecast' ? 'forecast' : 'projection', until, tax: false };
        if (intent.action !== 'tax' && minimum.test(short)) return { ...intent, action: 'projection', focus: 'minimum' };
    }
    if (['receivables', 'bills', 'due_list'].includes(intent.action)) {
        const inherited = { ...intent, action: 'due_list', incoming: intent.action === 'receivables' || intent.incoming };
        const categoryPhrase = until ? short.replace(until, ' ').trim() : when ? short.replace(when, ' ').trim() : short;
        const categoryText = /^(?:а|только|по)\s/u.test(text) && categoryPhrase.match(/^(?:по\s+)?([а-я]+)$/u)?.[1];
        const category = categoryText && searchCategory(categoryText);
        if (category && !inherited.incoming) {
            if (until || when) return { ...inherited, category, when: until ? null : when, until, tax: false, overdue: false };
            return { ...inherited, category };
        }
        if (/^(?:только |кто из них |что из этого )?(?:уже )?просроч/u.test(short)) return { ...inherited, overdue: true };
        if (periodOnly || deadlineOnly) return { ...inherited, when: periodOnly ? when : null, until: deadlineOnly ? until : null, tax: false, overdue: false };
    }
    return null;
}

export function periodBounds(when, today) {
    if (!when) return [today.slice(0, 7) + '-01', today];
    const dates = when.match(dateRange);
    if (dates) return [dates[1], dates[2]];
    const upcoming = when.match(upcomingDays);
    if (upcoming) return [today, shift(today, Number(upcoming[1] ?? 3))];
    if (quarter.test(when)) {
        const current = new Date(today);
        const month = Math.floor(current.getUTCMonth() / 3) * 3 - (/прошл/u.test(when) ? 3 : 0);
        const year = current.getUTCFullYear();
        return [new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10),
            new Date(Date.UTC(year, month + 3, 0)).toISOString().slice(0, 10)];
    }
    if (when === 'сегодня') return [today, today];
    if (when === 'вчера' || when === 'завтра') {
        const date = shift(today, when === 'вчера' ? -1 : 1);
        return [date, date];
    }
    const days = Number(when.match(/последн[а-я]*\s+(\d+)/u)?.[1]);
    if (days) return [shift(today, 1 - Math.min(days, 3650)), today];
    if (/недел/u.test(when)) {
        const monday = shift(today, -((new Date(today).getUTCDay() + 6) % 7));
        const offset = /прошл/u.test(when) ? -7 : /следующ/u.test(when) ? 7 : 0;
        return [shift(monday, offset), shift(monday, offset + 6)];
    }
    const current = new Date(today.slice(0, 7) + '-01');
    let month = current.getUTCMonth() - (/прошл/u.test(when) ? 1 : 0);
    let year = Number(when.match(/\b\d{4}\b/u)?.[0] ?? current.getUTCFullYear());
    const named = months.findIndex((name) => when.includes(name.slice(0, -1)) || (name === 'мая' && /\sма[йея]/u.test(when)));
    if (named >= 0) {
        month = named;
        if (!/\b\d{4}\b/u.test(when) && month > current.getUTCMonth()) year--;
    }
    return [new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10), new Date(Date.UTC(year, month + 1, 0)).toISOString().slice(0, 10)];
}

export function endDate(until, position) {
    if (/конц[ау]\s+(?:этой\s+)?недел/u.test(until ?? '')) return periodBounds('эта неделя', position.as_of)[1];
    if (!until || /конц/u.test(until)) return position.period_end;
    if (/зарплат/u.test(until)) return position.outflows.find((item) => item.category === 'payroll')?.date;
    const today = position.as_of;
    if (/сегодня/u.test(until)) return today;
    if (/завтра/u.test(until)) return shift(today, /послезавтра/u.test(until) ? 2 : 1);
    const iso = until.match(/\d{4}-\d{2}-\d{2}/u)?.[0];
    const digits = until.match(/\d+/gu) ?? [];
    const month = digits[1] && until.includes('.') ? Number(digits[1])
        : months.findIndex((name) => until.includes(name)) + 1;
    const year = digits.find((part) => part.length === 4) ?? today.slice(0, 4);
    const date = iso ?? `${year}-${String(month).padStart(2, '0')}-${digits[0]?.padStart(2, '0')}`;
    if (!Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) return null;
    if (!iso && !digits.includes(year) && date < today && date.slice(5, 7) < today.slice(5, 7)) {
        return endDate(`до ${Number(year) + 1}${date.slice(4)}`, position);
    }
    return date;
}

function answer(lead, rows = [], items = []) {
    return { reply: [lead, ...rows.map(({ label, value }) => `${label}: ${value}`),
        ...items.map(({ title, subtitle, amount }) => [title, subtitle, amount].filter(Boolean).join(' · '))].join('\n'),
    card: { lead, rows, items } };
}

export function financeAnswer(data, intent, trace, { plan, accounts, planned = [], reserveMinor = 0 }) {
    const position = financeAgent.position(data);
    const today = position.as_of;
    const available = position.balance.available_minor;
    const tax = data.bills.filter((bill) => open(bill) && bill.category === 'tax' && bill.amount_minor > bill.settled_minor)
        .sort((a, b) => a.due_date.localeCompare(b.due_date))[0];
    const taxEnd = tax && (tax.due_date < today ? today : tax.due_date);
    const list = (items) => items.map((item) => ({ title: item.counterparty_name ?? 'Банк',
        subtitle: [item.document_ref, dateText(item.due_date ?? item.expected_date ?? item.date)].filter(Boolean).join(' · '),
        amount: formatMoney(item.amount_minor) }));

    switch (intent.action) {
        case 'tax': {
            if (!tax) return answer('По выбранному счёту нет неоплаченного налогового платежа.');
            const remaining = tax.amount_minor - tax.settled_minor;
            const other = sum(data.bills.filter((bill) => open(bill) && bill.id !== tax.id && bill.due_date <= tax.due_date)
                .map((bill) => ({ amount_minor: bill.amount_minor - bill.settled_minor })));
            const covered = Math.min(remaining, Math.max(0, available - other));
            const lead = intent.coverage ? (covered === remaining ? 'Имеющихся денег хватает на налог.' : `На налог не хватает ${formatMoney(remaining - covered)}.`)
                : `Ближайший налоговый платёж — ${formatMoney(remaining)} к ${dateText(tax.due_date)}.`;
            trace.facts.push(`${tax.document_ref}: осталось ${formatMoney(remaining)}. Другие счета с таким же или более ранним сроком — ${formatMoney(other)}.`);
            return answer(lead, [{ label: 'Документ', value: tax.document_ref }, { label: 'Срок', value: dateText(tax.due_date) },
                { label: 'Покрытие текущим остатком', value: `${formatMoney(covered)} из ${formatMoney(remaining)} (${Math.floor(100 * covered / remaining)}%)` }]);
        }
        case 'document_status': {
            const matches = data.bills.filter((bill) => bill.document_ref?.toUpperCase() === intent.ref);
            if (matches.length === 1 && intent.focus) {
                const [bill] = matches;
                if (bill.status === 'cancelled') return answer(`Документ ${intent.ref} отменён.`);
                const remaining = Math.max(0, bill.amount_minor - bill.settled_minor);
                if (intent.focus === 'remaining') return answer(`По документу ${intent.ref} осталось оплатить ${formatMoney(remaining)}.`);
                return answer(`Срок оплаты документа ${intent.ref} — ${dateText(bill.due_date)}.`);
            }
            if (matches.length) return answer(`Документ ${intent.ref}.`, [], matches.map((bill) => ({
                title: bill.counterparty_name,
                subtitle: bill.status === 'cancelled' ? 'Отменён' : bill.settled_minor >= bill.amount_minor ? 'Оплачен'
                    : `${bill.settled_minor ? 'Частично оплачен' : 'К оплате'} · до ${dateText(bill.due_date)}`,
                amount: `${formatMoney(bill.settled_minor)} из ${formatMoney(bill.amount_minor)}`,
            })));
            const booked = data.transactions.filter((item) => item.status === 'booked' && item.document_ref?.toUpperCase() === intent.ref);
            return booked.length ? answer(`По документу ${intent.ref} есть проведённые операции.`, [], booked.map((item) =>
                ({ title: item.description, subtitle: dateText(item.booking_date), amount: signedMoney(item.amount_minor) })))
                : answer(`Документ ${intent.ref} по выбранному счёту не найден.`);
        }
        case 'all_balances': {
            const held = formatMoney(sum(data.accounts, 'held_minor'));
            const highest = Math.max(...data.accounts.map(({ available_balance_minor }) => available_balance_minor));
            const leaders = data.accounts.filter(({ available_balance_minor }) => available_balance_minor === highest);
            const lead = intent.focus === 'held' ? `По всем счетам банк удерживает ${held}.`
                : intent.focus === 'largest' ? `${leaders.length === 1 ? 'Больше всего доступно на счёте' : 'Одинаковый максимальный остаток на счетах'} ${leaders.map(({ name }) => `«${name}»`).join(', ')} — ${formatMoney(highest)}.`
                    : `По всем счетам доступно ${formatMoney(sum(data.accounts, 'available_balance_minor'))}.`;
            return answer(lead,
                [{ label: 'Удержано банком', value: held }],
                data.accounts.map((account) => ({ title: account.name, amount: formatMoney(account.available_balance_minor) })));
        }
        case 'scheduled': {
            const items = [...position.outflows.filter((item) => item.source === 'order'), ...planned];
            return answer(items.length ? 'Запланированные платежи по выбранному счёту.' : 'Запланированных платежей по выбранному счёту нет.', [], list(items));
        }
        case 'due_list': {
            const start = intent.when ? periodBounds(intent.when, today)[0] : null;
            const end = intent.until ? endDate(intent.until, position) : intent.tax ? taxEnd : intent.when ? periodBounds(intent.when, today)[1] : null;
            if ((intent.tax || intent.until) && !end) return answer('Уточните дату, до которой показать платежи.');
            const items = intent.incoming ? [...position.inflows, ...position.overdue_inflows] : data.bills.filter(open)
                .map((bill) => ({ ...bill, amount_minor: bill.amount_minor - bill.settled_minor }));
            const matches = items.filter((item) => {
                const date = item.expected_date ?? item.due_date;
                return date && item.amount_minor > 0 && (!start || date >= start) && (!end || date <= end)
                    && (!intent.receiptIds || intent.receiptIds.includes(item.id))
                    && !(intent.incoming && end && !intent.overdue && !intent.receiptIds && item.status === 'overdue')
                    && (!intent.category || intent.category === item.category)
                    && (!intent.excludeCategory || item.category !== intent.excludeCategory) && matchesAmount(item.amount_minor, intent.amountFilter)
                    && (!intent.overdue || (intent.incoming ? item.status === 'overdue' : date < today));
            }).sort((a, b) => (a.expected_date ?? a.due_date).localeCompare(b.expected_date ?? b.due_date));
            if (intent.incoming) trace.receiptIds = matches.map(({ id }) => id);
            if (intent.largest) {
                if (!matches.length) return answer('В предыдущем списке нет поступлений, которые можно сравнить.');
                const maximum = Math.max(...matches.map(({ amount_minor }) => amount_minor));
                const largest = matches.filter(({ amount_minor }) => amount_minor === maximum);
                trace.receiptIds = largest.map(({ id }) => id);
                if (largest.length > 1) return answer('В списке несколько одинаковых по сумме крупнейших поступлений.', [], list(largest));
                const [receipt] = largest;
                trace.selectedReceipt = receipt.id;
                return answer(`Самое крупное поступление в списке — ${formatMoney(maximum)} от ${receipt.counterparty_name ?? 'плательщика'}.`, [], list(largest));
            }
            const scope = end ? ` до ${dateText(end)} включительно` : '';
            const cards = list(matches);
            if (!intent.incoming) {
                for (const [index, bill] of matches.entries()) {
                    cards[index].prompt = `Оплати ${bill.document_ref}`;
                    cards[index].action = 'Оплатить';
                }
            }
            return answer(matches.length ? `${intent.overdue ? 'Просрочено' : intent.incoming ? 'Ожидается' : 'К оплате'}${scope} ${formatMoney(sum(matches))}.`
                : intent.overdue ? 'Просроченных платежей по этим условиям нет.' : `По этим условиям платежей${scope} нет.`, [], cards);
        }
        case 'receipt_reference': return answer('Уточните, какое поступление вы имеете в виду. Можно назвать клиента или номер документа.');
        case 'aggregate': {
            const [start, requestedEnd] = periodBounds(intent.when, today);
            const cutoff = plan?.search_days ? shift(today, -plan.search_days) : start;
            if (start < cutoff) return answer(`Тариф ${plan.name} позволяет анализировать выписку с ${dateText(cutoff)}. Выберите более короткий период.`);
            const end = requestedEnd < today ? requestedEnd : today;
            if (start > end) return answer('За этот период ещё нет проведённых операций.');
            const transactions = intent.all ? accounts().flatMap((account) => account.transactions) : data.transactions;
            const query = searchQuery({ ...data, transactions }, intent.text);
            const category = intent.category ?? query.category;
            const subject = intent.direction === 'out' && intent.text.match(/(?:расход[а-я]*|потрат[а-я]*|ушло)\s+на\s+([а-я][а-я\s-]*?)(?=\s+(?:за|по|в)\s|[?.!,]|$)/u)?.[1]?.trim();
            if (!category && !query.counterparties.length && subject && !/^(?:все|счет[а-я]*|этой недел)/u.test(subject)) {
                return askReadClarification(trace, readClarification('category', intent,
                    `Уточните, как найти «${subject}» в выписке: какую категорию использовать?`));
            }
            trace.category = category;
            const excludeCategory = intent.excludeCategory ?? query.excludeCategory;
            const matchingTransactions = transactions.filter((item) => item.status === 'booked' && item.booking_date <= today
                && (intent.direction === 'both' || (intent.direction === 'out' ? item.amount_minor < 0 : item.amount_minor > 0))
                && (!intent.all || item.category !== 'transfer') && (!category || item.category === category)
                && (!excludeCategory || item.category !== excludeCategory)
                && matchesAmount(item.amount_minor, intent.amountFilter ?? query.amountFilter)
                && (!query.counterparties.length || query.counterparties.some(({ id }) => id === item.counterparty_id)));
            const matches = matchingTransactions.filter((item) => item.booking_date >= start && item.booking_date <= end);
            trace.facts.push(`Проведённых операций с ${start} по ${end}: ${matches.length}.`);
            if (intent.direction === 'both') {
                return answer(`Итоги с ${dateText(start)} по ${dateText(end)}.`, [
                    { label: 'Счёт', value: intent.all ? 'Все счета' : position.account_name },
                    { label: 'Поступило', value: formatMoney(sum(matches.filter((item) => item.amount_minor > 0))) },
                    { label: 'Списано', value: formatMoney(-sum(matches.filter((item) => item.amount_minor < 0))) },
                ]);
            }
            const groups = new Map();
            for (const item of matches) {
                const label = intent.byCategory ? categoryLabels[item.category] ?? 'Прочее' : item.counterparty_name ?? 'Банк';
                groups.set(label, (groups.get(label) ?? 0) + Math.abs(item.amount_minor));
            }
            const total = Math.abs(sum(matches));
            const rows = [{ label: 'Счёт', value: intent.all ? 'Все счета' : position.account_name }, { label: 'Операций', value: String(matches.length) }];
            if (category) rows.push({ label: 'Категория', value: categoryLabels[category] ?? category });
            if (intent.compare) {
                const [from, to] = periodBounds(intent.compare, today);
                if (plan?.search_days && from < cutoff) return answer(`Период для сравнения начинается раньше доступной истории по тарифу ${plan.name}.`);
                if (from > today) return answer('Для сравнения выберите прошедший период.');
                const priorMatches = matchingTransactions.filter((item) => item.booking_date >= from && item.booking_date <= to);
                const prior = Math.abs(sum(priorMatches));
                rows.push({ label: `С ${dateText(from)} по ${dateText(to < today ? to : today)}`, value: formatMoney(prior) },
                    { label: 'Разница', value: total === prior ? formatMoney(0) : signedMoney(total - prior) });
                if (intent.showComparisonOperations) {
                    const items = [...matches.map((item) => ({ item, period: 'Основной период' })),
                        ...priorMatches.map((item) => ({ item, period: 'Период сравнения' }))]
                        .map(({ item, period }) => ({ title: item.description ?? item.counterparty_name ?? 'Операция',
                            subtitle: [period, dateText(item.booking_date), item.document_ref].filter(Boolean).join(' · '),
                            amount: signedMoney(item.amount_minor) }));
                    return answer(items.length ? 'Операции, из которых сложилась разница.' : 'В обоих периодах подходящих операций нет.', rows, items);
                }
            }
            const ranked = [...groups].sort((a, b) => b[1] - a[1]).slice(0, 8);
            return answer(`${intent.direction === 'out' ? 'Расходы' : 'Поступления'} с ${dateText(start)} по ${dateText(end)} — ${formatMoney(total)}.`,
                rows,
                ranked.map(([title, amount]) => ({ title, amount: formatMoney(amount),
                    ...(ranked.length > 1 ? { bar: amount / ranked[0][1] } : {}) })));
        }
        case 'purchase_budget':
        case 'projection': {
            const purchaseDate = shift(today, intent.timing === 'послезавтра' ? 2 : intent.timing === 'завтра' ? 1 : 0);
            const purchaseMonth = new Date(purchaseDate);
            const defaultEnd = intent.action === 'purchase_budget' && purchaseDate > position.period_end
                ? new Date(Date.UTC(purchaseMonth.getUTCFullYear(), purchaseMonth.getUTCMonth() + 1, 0)).toISOString().slice(0, 10)
                : position.period_end;
            const end = intent.until ? endDate(intent.until, position) : intent.tax ? taxEnd : intent.when ? periodBounds(intent.when, today)[1]
                : defaultEnd;
            if (!end || end < today) return askReadClarification(trace, readClarification('date', intent, 'Укажите будущую дату прогноза. Например, «до 15 декабря».'));
            const baseline = cashForecast(data, planned, { allDays: true });
            const day = baseline.daily.find((entry) => entry.date === end);
            if (!day) return answer('Прогноз доступен в пределах 12 календарных месяцев, включая текущий.');
            const low = baseline.daily.filter((entry) => entry.date <= end).reduce((min, entry) => entry.balance < min.balance ? entry : min,
                { date: today, balance: available });
            if (intent.action === 'purchase_budget') {
                if (intent.reserveMinor === null) return answer('Укажите сумму резерва. Например, «сохранив резерв 200 000 BYN».');
                if (purchaseDate > end) return askReadClarification(trace, readClarification('date', intent, 'Укажите дату окончания прогноза не раньше дня покупки.'));
                const reserve = intent.reserveMinor ?? reserveMinor;
                const opening = baseline.daily.find((entry) => entry.date === shift(purchaseDate, -1))?.balance ?? available;
                const purchaseLow = baseline.daily.filter((entry) => entry.date >= purchaseDate && entry.date <= end)
                    .reduce((min, entry) => entry.balance < min.balance ? entry : min, { date: purchaseDate, balance: opening });
                const budget = Math.max(0, purchaseLow.balance - reserve);
                const purchaseLabel = purchaseDate === today ? 'сегодня' : dateText(purchaseDate);
                trace.assumptions.push('Покупка с выбранного счёта. Учтены ожидаемые поступления и платежи до конца периода.');
                const lead = budget ? `По прогнозу, ${purchaseLabel} можно потратить до ${formatMoney(budget)} и сохранить резерв до ${dateText(end)} включительно.`
                    : `По прогнозу, на покупку ${purchaseLabel} нет свободной суммы при резерве ${formatMoney(reserve)} до ${dateText(end)}.`;
                return answer(lead, [
                    { label: 'Счёт', value: position.account_name },
                    { label: intent.reserveMinor === undefined ? 'Резерв по умолчанию' : 'Резерв из запроса', value: formatMoney(reserve) },
                    { label: `Минимум без покупки · ${dateText(purchaseLow.date)}`, value: formatMoney(purchaseLow.balance) },
                ]);
            }
            const rows = [{ label: 'Остаток к дате', value: formatMoney(day.balance) },
                { label: `Минимум до этой даты · ${dateText(low.date)}`, value: formatMoney(low.balance) }];
            if (intent.delayText) {
                const unspecified = intent.receiptId && !/(?:на|через)\s+(?:\d|недел|день|сутки)/u.test(intent.delayText);
                const count = Number(intent.delayText.match(/(?:на|через)\s+(\d+)/u)?.[1] ?? 1);
                const days = /недел/u.test(intent.delayText) ? count * 7 : count;
                if (!Number.isSafeInteger(days) || days < 1 || days > 365) return answer('Укажите задержку от 1 до 365 дней.');
                const receipts = position.inflows.filter((item) => item.date <= end);
                const query = searchQuery(data, intent.delayText);
                const ref = intent.delayText.match(reference)?.[0]?.toUpperCase();
                const matches = receipts.filter((item) => intent.receiptId ? item.id === intent.receiptId : (!ref || item.document_ref?.toUpperCase() === ref)
                    && (!query.counterparties.length || query.counterparties.some(({ id }) => id === item.counterparty_id)));
                if (!matches.length) return answer('До этой даты не нашёл подходящего ожидаемого поступления.');
                if (matches.length > 1 && !/все поступ|все клиент/u.test(intent.delayText)) {
                    return { ...answer('Какое поступление задержится? Укажите документ или скажите «все поступления».', [], list(matches)), clarification: 'delay' };
                }
                const receiptIds = matches.map(({ id }) => id);
                const scenario = cashForecast(data, planned, { allDays: true,
                    receiptDelays: unspecified ? undefined : new Map(receiptIds.map((id) => [id, days])),
                    excludedReceiptIds: unspecified ? new Set(receiptIds) : undefined });
                const scenarioBalance = scenario.daily.find((entry) => entry.date === end).balance;
                if (intent.receiptId) {
                    const [receipt] = matches;
                    trace.selectedReceipt = receipt.id;
                    trace.receiptIds = receiptIds;
                    rows.push({ label: 'Поступление', value: [receipt.counterparty_name, receipt.document_ref, formatMoney(receipt.amount_minor)].filter(Boolean).join(' · ') });
                }
                rows.push({ label: unspecified ? 'Если деньги не придут до этой даты' : `При задержке на ${days} дн.`, value: formatMoney(scenarioBalance) });
                if (intent.receiptId) rows.push({ label: 'Изменение остатка', value: scenarioBalance === day.balance ? formatMoney(0) : signedMoney(scenarioBalance - day.balance) });
                trace.assumptions.push(unspecified ? 'Дата поступления неизвестна. Исключил выбранное поступление на весь период прогноза.'
                    : `Сдвинул на ${days} дн. ожидаемые поступления: ${matches.map((item) => item.document_ref ?? item.id).join(', ')}.`);
            }
            trace.assumptions.push('Прогноз учитывает ожидаемые поступления, известные платежи и оценку по истории счёта.');
            const result = answer(intent.focus === 'minimum' ? `Самый низкий прогнозный остаток до ${dateText(end)} — ${formatMoney(low.balance)} ${dateText(low.date)}.`
                : `Прогноз по счёту «${position.account_name}» на ${dateText(end)}.`, rows);
            const points = baseline.daily.filter(({ date }) => date <= end);
            if (points.length > 1) result.card.chart = {
                title: intent.delayText ? 'Базовый прогноз по дням' : 'Остаток на конец дня',
                points: points.map(({ date, balance }) => ({ date, balance })),
            };
            return result;
        }
        default: return null;
    }
}
