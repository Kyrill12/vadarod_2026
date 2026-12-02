import { formatMoney } from '../public/money.js';
import { analyticsAgent } from './analytics-agent.mjs';
import { dateText } from './finance-agent.mjs';

export const purchaseExample = 'А что если сегодня купить оборудование за 250 000 BYN и оставить резерв 100 000 BYN?';

const money = String.raw`(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[,.](\d{1,2}))?(?:\s*(тысяч[а-я]*|тыс\.?))?(?:\s*(?:byn|br|(?:белорусск[а-я]*\s+|бел\.\s*)?руб(?:л[а-я]*)?\.?))?`;
const amount = new RegExp(String.raw`(?<![\p{L}\p{N}.,+\-−])${money}(?![\p{L}\p{N}]|[.,]\d)`, 'gu');
const otherCurrency = /[₽€$£¥]|\b(?:rub|rur|usd|eur|gbp|pln|kzt|uah|cny|jpy|chf|try|kgs|uzs|usdt)\b|российск[а-я]*\s+руб|доллар|евро|тенге|злот|грив|юан|(?:^|\s)сом(?:ов|а)?(?![а-я])/u;
const units = ['ноль', 'один', 'два', 'три', 'четыре', 'пять', 'шесть', 'семь', 'восемь', 'девять'];
const teens = ['десять', 'одиннадцать', 'двенадцать', 'тринадцать', 'четырнадцать', 'пятнадцать', 'шестнадцать', 'семнадцать', 'восемнадцать', 'девятнадцать'];
const tens = ['двадцать', 'тридцать', 'сорок', 'пятьдесят', 'шестьдесят', 'семьдесят', 'восемьдесят', 'девяносто'];
const hundreds = ['сто', 'двести', 'триста', 'четыреста', 'пятьсот', 'шестьсот', 'семьсот', 'восемьсот', 'девятьсот'];
const wordValues = new Map([
    ...units.map((word, i) => [word, i]), ['одна', 1], ['две', 2],
    ...teens.map((word, i) => [word, 10 + i]), ...tens.map((word, i) => [word, 20 + i * 10]),
    ...hundreds.map((word, i) => [word, (i + 1) * 100]),
]);
const unitPattern = [...units, 'одна', 'две'].join('|');
const underHundred = `(?:${teens.join('|')}|(?:${tens.join('|')})(?:\\s+(?:${unitPattern})(?![а-я]))?|${unitPattern})`;
const group = `(?:(?:${hundreds.join('|')})(?:\\s+${underHundred})?|${underHundred})`;
const writtenMoney = new RegExp(`(?<![а-я\\d])(?:${group}\\s+)?(тысяч(?:а|и|у)?|миллион(?:а|ов)?)(?![а-я])(?:\\s+${group}(?![а-я]))?|(?<![а-я\\d])${group}(?![а-я])(?=\\s*(?:byn|руб[а-я]*)(?![а-яa-z]))`, 'gu');
const reserveMarker = /(?<![а-я])(?:резерв(?:а|ом|е)?|подушк[ауи]|неснижаем[а-я]*\s+остат[а-я]*)(?![а-я])/u;

const wordTotal = (text) => text.trim().split(/\s+/u).reduce((total, word) => total + (wordValues.get(word) ?? 0), 0);

export function normalizePurchaseAmounts(text) {
    // Keep an existing digit before its scale word, e.g. «250 тысяч».
    return text.replace(writtenMoney, (match, scale, at) => {
        if (!scale) return String(wordTotal(match));
        const index = match.indexOf(scale);
        const prefix = match.slice(0, index).trim();
        if (!prefix && /\d\s*$/u.test(text.slice(0, at))) return match;
        const leading = prefix ? wordTotal(prefix) : 1;
        return String(leading * (scale.startsWith('тысяч') ? 1000 : 1_000_000) + wordTotal(match.slice(index + scale.length)));
    });
}

export function purchaseFollowUp(question, message, replaceAmount = false) {
    const value = normalizePurchaseAmounts(message.replace(/^(?:давай(?:те)?|да|пусть будет)[,\s]+/u, '').replace(/[.!?\s]+$/u, '').trim());
    if (readAmount(`за ${value}`) === null || !/^\d[\d ,.\u00a0\u202f]*(?:\s*тыс(?:яч[а-я]*)?\.?)?(?:\s*(?:byn|br|руб[а-я]*))?$/u.test(value)) return null;
    const source = question || 'что если купить';
    const reserveAt = source.match(reserveMarker)?.index ?? source.length;
    const purchase = source.slice(0, reserveAt).replace(/[.!?\s]+$/u, '');
    if (replaceAmount) {
        if (readAmount(purchase) === null) return null;
        const [previous] = purchase.matchAll(amount);
        const before = purchase.slice(0, previous.index);
        const after = purchase.slice(previous.index + previous[0].length);
        return `${before}${value} ${after} ${source.slice(reserveAt)}`.trim();
    }
    const followUp = /(?:^|\s)за$/u.test(purchase) ? value : `за ${value}`;
    return `${purchase} ${followUp} ${source.slice(reserveAt)}`.trim();
}

export function updatePurchaseReserve(question, message) {
    if (otherCurrency.test(message)) return null;
    const text = normalizePurchaseAmounts(message);
    if (readAmount(text, { reserve: true }) === null) return null;
    const [value] = text.matchAll(amount);
    const base = question.split(reserveMarker)[0].replace(/\s+и\s+(?:оставить|сохранить)\s*$/u, '').trim();
    return `${base} резерв ${value[0]}`;
}

export function readPurchaseReserve(text) {
    const [, reserve] = normalizePurchaseAmounts(text).split(reserveMarker);
    return reserve === undefined ? undefined : readAmount(reserve, { reserve: true });
}

function readAmount(text, { reserve = false } = {}) {
    const matches = [...text.matchAll(amount)];
    if (matches.length !== 1) return null;
    const [match, whole, cents = '', thousands] = matches[0];
    const before = text.slice(0, matches[0].index);
    const after = text.slice(before.length + match.length);
    if (/\d/u.test(before + after) || /(?:минус|[-−+])\s*$/u.test(before)) return null;
    if (!reserve && !/(?:byn|br|руб[а-я]*)\.?$/u.test(match) &&
        !/(?:^|\s)(?:за|на|сумму|(?:по)?трач[у]|(?:по)?трат[а-я]*|запла[чт][а-я]*)\s*$/u.test(before)) return null;
    const minor = (Number(whole.replace(/\s/gu, '')) * 100 + Number(cents.padEnd(2, '0'))) * (thousands ? 1000 : 1);
    return Number.isSafeInteger(minor) ? minor : null;
}

function planItem(title, plan) {
    return {
        title,
        subtitle: `На конец периода ${formatMoney(plan.endingBalanceMinor)}`,
        amount: formatMoney(plan.minimumBalanceMinor),
        tone: plan.cashGapDate ? 'negative' : plan.reserveBreachDate ? 'warning' : 'positive',
    };
}

// level follows the plan: 1 compares buying today with not buying at the default reserve; 2 adds the user's own reserve
// and buying after the expected receipt; 3 adds the check against receipts arriving late.
export function purchaseScenario(data, text, trace, defaultReserveMinor = 0, level = 3, timing = null) {
    const example = { label: 'Попробовать пример', prompt: purchaseExample };
    const explain = (reply) => ({ reply, card: { choices: [example] } });
    if (otherCurrency.test(text)) return explain('Прогноз по счёту доступен в белорусских рублях (BYN).');
    if (/завтра|послезавтра|через|следующ[а-я]*\s+(?:день|недел|месяц)|\d\s*(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)|до\s+\d/u.test(text)) {
        return explain('Укажи сумму покупки на сегодня. Я сравню её с покупкой после ожидаемого поступления до конца текущего месяца.');
    }

    const parts = text.split(reserveMarker);
    const purchaseMinor = readAmount(parts[0]);
    const ownReserve = parts.length === 2 && level >= 2;
    const reserveMinor = ownReserve ? readAmount(parts[1], { reserve: true }) : defaultReserveMinor;
    const expense = parts[0].match(/(?<![а-я])(?:куп(?:лю|им|ить|ит|ят)|покупк[а-я]*|(?:по)?трат[а-я]*|(?:по)?трачу|запла[чт][а-я]*|опла[чт][а-я]*)(?![а-я])/u);
    if (!expense || /(?:^|\s)не\s*$/u.test(parts[0].slice(0, expense.index)) ||
        purchaseMinor === null || purchaseMinor === 0 || reserveMinor === null || parts.length > 2 ||
        /(?<![а-я])(?:и|или)\s+(?:(?:еще|также)\s+)?(?:куп|оплат|заплат|перев|потрат|получ|возьм|понес)|рост\s+|снижени[ея]\s+|%/u.test(text)) {
        return explain('Укажи сумму одной покупки. Можно добавить резерв, который хочешь сохранить. Например: «Что если купить оборудование за 250 000 BYN и оставить резерв 100 000 BYN?»');
    }

    const purchaseThisWeek = /(?:на\s+этой|в\s+течение\s+этой|до\s+конца\s+этой)\s+недел/u.test(text);
    const weekEnd = new Date(data.company.business_date);
    weekEnd.setUTCDate(weekEnd.getUTCDate() + (7 - weekEnd.getUTCDay()) % 7);
    const purchaseBy = purchaseThisWeek ? weekEnd.toISOString().slice(0, 10) : undefined;
    const { today, todayWithoutReceipts, skip, withoutReceipts, afterReceipt, afterNextReceipt, preferredPlan } =
        analyticsAgent.simulate(data, { purchaseMinor, reserveMinor, purchaseBy });
    trace.step(`Сравнил варианты покупки на ${formatMoney(purchaseMinor)} и сценарий задержки поступлений.`);
    trace.facts.push(`Доступно на ${dateText(today.startDate)}: ${formatMoney(today.openingBalanceMinor)}.`,
        ...skip.events.map((event) => `${event.type === 'receipt' ? 'Поступление' : 'Обязательство'} ${event.documentRef ?? event.id}: ${formatMoney(event.amountMinor)} · ${dateText(event.date)}.`));
    trace.assumptions.push(ownReserve ? `Резерв из запроса: ${formatMoney(reserveMinor)}.` : `Резерв по умолчанию: ${formatMoney(reserveMinor)}.`);
    if (skip.events.some(({ type }) => type === 'receipt')) trace.assumptions.push('Ожидаемые поступления придут в срок и полной суммой.');
    trace.gaps.push('Расходы без выставленного счёта в банке не учтены.');
    if (timing === 'next_receipt') {
        if (level < 2) {
            trace.conclusion = 'Сравнение с покупкой после поступления доступно на тарифах Pro и Max.';
            return { reply: trace.conclusion };
        }
        if (!afterNextReceipt) {
            trace.conclusion = purchaseBy ? 'До конца выбранной недели ожидаемых поступлений нет.'
                : 'До конца месяца ожидаемых поступлений нет.';
            trace.brief = `${trace.conclusion} Поэтому сравнить покупку сейчас и после поступления в этом периоде не получится.`;
            return { reply: trace.conclusion };
        }
        const date = dateText(afterNextReceipt.purchaseDate);
        const minimum = formatMoney(afterNextReceipt.minimumBalanceMinor);
        const todayMinimum = formatMoney(today.minimumBalanceMinor);
        trace.conclusion = `Если купить после ближайшего поступления ${date}, минимальный остаток составит ${minimum}. `
            + (afterNextReceipt.keepsReserve ? `Резерв ${formatMoney(reserveMinor)} сохранится по прогнозу.`
                : `Остаток всё ещё опустится ниже резерва ${formatMoney(reserveMinor)}.`);
        trace.brief = afterNextReceipt.minimumBalanceMinor > today.minimumBalanceMinor
            ? `Если дождаться зачисления ${date}, деньги будут доступны до покупки. По прогнозу минимальный остаток вырастет с ${todayMinimum} до ${minimum}.`
            : `По этому прогнозу ожидание не повышает минимальный остаток. При покупке сейчас минимум ${todayMinimum}, после поступления — ${minimum}.`;
        return { reply: trace.conclusion, card: { lead: trace.conclusion, rows: [
            { label: 'Сумма покупки', value: formatMoney(purchaseMinor) },
            { label: 'Резерв', value: formatMoney(reserveMinor) },
            { label: 'Минимум при покупке сейчас', value: todayMinimum },
            { label: `Минимум при покупке после поступления · ${date}`, value: minimum },
        ], notes: [{ text: 'Сценарий предполагает, что деньги зачислятся до покупки.' }] } };
    }
    const risk = today.cashGapDate ? `При покупке сегодня ${dateText(today.cashGapDate)} может возникнуть кассовый разрыв до ${formatMoney(today.cashGapMinor)}.`
        : today.reserveBreachDate ? `При покупке сегодня ${dateText(today.reserveBreachDate)} остаток опустится ниже резерва.`
        : todayWithoutReceipts.reserveBreachDate ? 'При покупке сегодня остаток зависит от ожидаемых поступлений.'
        : 'По прогнозу покупка сегодня укладывается в бюджет.';
    let recommendation = 'Даже без покупки прогноз показывает риск нехватки денег или снижения остатка ниже резерва.';
    if (preferredPlan === 'buy_today') {
        recommendation = `Даже без ожидаемых поступлений минимальный остаток составит ${formatMoney(todayWithoutReceipts.minimumBalanceMinor)}.`;
    } else if (preferredPlan === 'buy_after_receipt' && level < 2) {
        recommendation = 'Покупать сегодня рискованно: лучше подождать поступлений.';
    } else if (preferredPlan === 'buy_after_receipt') {
        recommendation = `Лучше дождаться фактического зачисления. По графику покупка укладывается в бюджет с ${dateText(afterReceipt.purchaseDate)}.`;
    } else if (preferredPlan === 'skip_purchase') {
        recommendation = purchaseBy ? 'По прогнозу покупку лучше отложить за пределы этой недели.' : 'Покупку лучше отложить до конца периода.';
    }

    trace.conclusion = `${risk} ${recommendation}`;
    return {
        reply: trace.conclusion,
        card: {
            title: `Минимальный остаток до ${dateText(today.endDate)}`,
            items: [
                planItem('Купить сегодня', today),
                ...(afterReceipt && level >= 2 ? [planItem(`Купить после поступления · ${dateText(afterReceipt.purchaseDate)}`, afterReceipt)] : []),
                planItem('Без покупки', skip),
            ],
            rows: [
                { label: 'Сумма покупки', value: formatMoney(purchaseMinor) },
                ...(purchaseBy ? [{ label: 'Срок покупки', value: `До ${dateText(purchaseBy)} включительно` }] : []),
                { label: ownReserve ? 'Резерв' : 'Резерв (по умолчанию)', value: formatMoney(reserveMinor) },
                ...(level >= 3 ? [{ label: 'Купить сегодня, если поступления задержатся', value: formatMoney(todayWithoutReceipts.minimumBalanceMinor),
                    tone: todayWithoutReceipts.cashGapDate ? 'negative' : todayWithoutReceipts.reserveBreachDate ? 'warning' : 'positive' }] : []),
            ],
            notes: level >= 3 && withoutReceipts.reserveBreachDate ? [{
                tone: 'warning',
                text: `При задержке поступлений уже ${dateText(withoutReceipts.reserveBreachDate)} остаток может опуститься ниже порога даже без покупки. Минимум — ${formatMoney(withoutReceipts.minimumBalanceMinor)}.`,
            }] : [],
        },
    };
}
