import { formatMoney } from '../public/money.js';
import { analyticsAgent } from './analytics-agent.mjs';
import { dateText } from './finance-agent.mjs';

export const purchaseExample = 'А что если сегодня купить оборудование за 250 000 BYN и оставить резерв 100 000 BYN?';

const money = String.raw`(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[,.](\d{1,2}))?(?:\s*(тысяч[а-я]*|тыс\.?))?(?:\s*(?:byn|br|(?:белорусск[а-я]*\s+|бел\.\s*)?руб(?:л[а-я]*)?\.?))?`;
const amount = new RegExp(String.raw`(?<![\p{L}\p{N}.,+\-−])${money}(?![\p{L}\p{N}]|[.,]\d)`, 'gu');
const otherCurrency = /[₽€$£¥]|\b(?:rub|rur|usd|eur|gbp|pln|kzt|uah|cny|jpy|chf|try|kgs|uzs|usdt)\b|российск[а-я]*\s+руб|доллар|евро|тенге|злот|грив|юан|(?:^|\s)сом(?:ов|а)?(?![а-я])/u;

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
export function purchaseScenario(data, text, trace, defaultReserveMinor = 0, level = 3) {
    const example = { label: 'Попробовать пример', prompt: purchaseExample };
    const explain = (reply) => ({ reply, card: { choices: [example] } });
    if (otherCurrency.test(text)) return explain('Прогноз по счёту доступен в белорусских рублях (BYN).');
    if (/завтра|послезавтра|через|следующ[а-я]*\s+(?:день|недел|месяц)|\d\s*(?:января|февраля|марта|апреля|мая|июня|июля|августа|сентября|октября|ноября|декабря)|до\s+\d/u.test(text)) {
        return explain('Укажи сумму покупки на сегодня. Я сравню её с покупкой после ожидаемого поступления до конца текущего месяца.');
    }

    const parts = text.split(/(?<![а-я])(?:резерв(?:а|ом|е)?|подушк[ауи]|неснижаем[а-я]*\s+остат[а-я]*)(?![а-я])/u);
    const purchaseMinor = readAmount(parts[0]);
    const ownReserve = parts.length === 2 && level >= 2;
    const reserveMinor = ownReserve ? readAmount(parts[1], { reserve: true }) : defaultReserveMinor;
    const expense = parts[0].match(/(?<![а-я])(?:куп(?:лю|им|ить|ит|ят)|покупк[а-я]*|(?:по)?трат[а-я]*|(?:по)?трачу|запла[чт][а-я]*|опла[чт][а-я]*)(?![а-я])/u);
    if (!expense || /(?:^|\s)не\s*$/u.test(parts[0].slice(0, expense.index)) ||
        purchaseMinor === null || purchaseMinor === 0 || reserveMinor === null || parts.length > 2 ||
        /(?<![а-я])(?:и|или)\s+(?:(?:еще|также)\s+)?(?:куп|оплат|заплат|перев|потрат|получ|возьм|понес)|рост\s+|снижени[ея]\s+|%/u.test(text)) {
        return explain('Укажи сумму одной покупки. Можно добавить резерв, который хочешь сохранить. Например: «Что если купить оборудование за 250 000 BYN и оставить резерв 100 000 BYN?»');
    }

    const { today, todayWithoutReceipts, skip, withoutReceipts, afterReceipt, preferredPlan } =
        analyticsAgent.simulate(data, { purchaseMinor, reserveMinor });
    trace.step(`Сравнил варианты покупки на ${formatMoney(purchaseMinor)} и сценарий задержки поступлений.`);
    trace.facts.push(`Доступно на ${dateText(today.startDate)}: ${formatMoney(today.openingBalanceMinor)}.`,
        ...skip.events.map((event) => `${event.type === 'receipt' ? 'Поступление' : 'Обязательство'} ${event.documentRef ?? event.id}: ${formatMoney(event.amountMinor)} · ${dateText(event.date)}.`));
    trace.assumptions.push(ownReserve ? `Резерв из запроса: ${formatMoney(reserveMinor)}.` : `Резерв по умолчанию: ${formatMoney(reserveMinor)}.`);
    if (skip.events.some(({ type }) => type === 'receipt')) trace.assumptions.push('Ожидаемые поступления придут в срок и полной суммой.');
    trace.gaps.push('Расходы без выставленного счёта в банке не учтены.');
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
        recommendation = 'Покупку лучше отложить до конца периода.';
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
