import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';
import { financeAgent, financeCards, signedMoney } from './finance-agent.mjs';
import { analyticsAgent } from './analytics-agent.mjs';
import { riskAgent } from './risk-agent.mjs';
import { paymentAgent } from './payment-agent.mjs';
import { findRecurring, recurringCard, recurringText } from './recurring.mjs';

export { analyticsAgent, financeAgent, paymentAgent };

const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е').replaceAll('«', '').replaceAll('»', '').trim();
const documentNumbers = (text) => text.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? [];

function localIntent(message) {
    const text = normalize(message);
    if (/что\s*,?\s*если|спрогноз|прогноз|перепланир/u.test(text)) return { action: 'unsupported' };
    const payment = text.match(/^(?:пожалуйста[, ]+)?(?:подготовь(?:те)?\s+платеж|оплати(?:те)?|погаси(?:те)?|переведи(?:те)?|заплати(?:те)?)\s+(.+)$/u);
    if (payment) {
        const target = payment[1];
        if (documentNumbers(target).length > 1 || /\sи\s/u.test(target)) return { action: 'single_payment' };
        if (/[₽€$£¥]|\b(?:rub|rur|usd|eur|gbp|pln|kzt)\b|российск[а-я]*\s+руб|доллар|евро|тенге|злот/u.test(target)) {
            return { action: 'unsupported_currency' };
        }
        const amount = target.match(/(?:^|\s)(\d{1,3}(?:[ \u00a0\u202f]\d{3})+|\d+)(?:[,.](\d{1,2}))?\s*(тысяч[а-я]*|тыс\.?|byn|br|(?:белорусск[а-я]*\s+|бел\.\s*)?руб(?:л[а-я]*)?)(?=$|[\s.,!?])/u);
        if (!amount && /(?:^|\s)\d/u.test(target)) return { action: 'invalid_amount' };
        const amountMinor = amount ? Math.round(Number(`${amount[1].replace(/\s/g, '')}.${amount[2] ?? '0'}`) * (amount[3].startsWith('тыс') ? 100_000 : 100)) : null;
        return { action: 'payment', target, amountMinor };
    }
    if (/регулярн|ежемесячн|повторяющ|подписк|каждый\s+месяц|платежный\s+календар/u.test(text)) return { action: 'recurring' };
    if (/свободн|(?:могу|можно|сможем)\s+(?:по)?тратить/u.test(text)) return { action: 'free' };
    if (/баланс|остаток|сколько денег/u.test(text)) return { action: 'balance' };
    if (/выписк|истори|операци/u.test(text)) return { action: 'history' };
    if (/кто\s+(?:нам\s+)?должен|дебитор|ожида[а-я]*\s+поступ|поступлени[а-я]*\s+ожида|ждем\s+(?:денег|оплат)/u.test(text)) {
        return { action: 'receivables' };
    }
    if (/расход|поступ|итог|оборот/u.test(text)) return { action: 'summary' };
    if (/обязательств|счета|к оплате|что оплатить/u.test(text)) return { action: 'bills' };
    return null;
}

async function modelIntent(message) {
    const aiaiKey = process.env.AIAI_API_KEY?.trim();
    const apiKey = aiaiKey || process.env.OPENAI_API_KEY?.trim();
    if (!apiKey) return null;

    const instructions = 'Classify a Russian banking question. Never infer a payment request. Use unknown for any payment, forecast, mixed, ambiguous or unrelated prompt.';
    const actions = ['balance', 'free', 'history', 'receivables', 'summary', 'bills', 'recurring', 'unknown'];
    const provider = aiaiKey ? 'AIAI.BY' : 'OpenAI';
    const endpoint = aiaiKey ? 'https://api.aiai.by/v1/chat/completions' : 'https://api.openai.com/v1/responses';
    const body = aiaiKey ? {
        model: process.env.AIAI_MODEL?.trim() || 'gemini-3.5-flash-lite',
        messages: [
            { role: 'system', content: `${instructions} Return only a JSON object with an action field set to one of: ${actions.join(', ')}.` },
            { role: 'user', content: message },
        ],
    } : {
        model: process.env.OPENAI_MODEL || 'gpt-6.2-sol', store: false,
        instructions: `${instructions} Respond using the supplied schema.`,
        input: message,
        text: { format: { type: 'json_schema', name: 'chat_intent', strict: true, schema: {
            type: 'object', additionalProperties: false, required: ['action'],
            properties: { action: { type: 'string', enum: actions } },
        } } },
    };

    try {
        const response = await fetch(endpoint, {
            method: 'POST', signal: AbortSignal.timeout(8000),
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
        });
        if (!response.ok) {
            console.warn(`[${provider}] Ошибка классификации: HTTP ${response.status}.`);
            return null;
        }
        const result = await response.json();
        const output = aiaiKey ? result.choices?.[0]?.message?.content :
            result.output?.flatMap((item) => item.content ?? []).find((item) => item.type === 'output_text')?.text;
        if (typeof output !== 'string') return null;
        const json = output.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1');
        const action = JSON.parse(json)?.action;
        return actions.includes(action) ? { action } : null;
    } catch {
        console.warn(`[${provider}] Не удалось получить или разобрать ответ классификатора.`);
        return null;
    }
}

const monthName = new Intl.DateTimeFormat('ru-RU', { month: 'long', timeZone: 'UTC' });

function summaryCard(data) {
    const summary = analyticsAgent.summary(data);
    return {
        lead: 'Итоги месяца по выбранному счёту.',
        title: `Итоги за ${monthName.format(new Date(`${data.company.business_date}T00:00:00Z`))}`,
        rows: [
            { label: 'Поступило', value: signedMoney(summary.incoming || 0), tone: 'positive' },
            { label: 'Списано', value: summary.outgoing ? signedMoney(-summary.outgoing) : '0 BYN' },
            { label: 'Осталось оплатить по счетам', value: formatMoney(summary.outstanding), tone: summary.outstanding ? 'warning' : null },
        ],
    };
}

export const orchestratorAgent = {
    async answer(bank, accountId, message) {
        const data = financeAgent.snapshot(bank, accountId);
        const intent = localIntent(message) ?? await modelIntent(message);
        switch (intent?.action) {
            case 'balance': return { reply: financeAgent.balance(data), card: financeCards.balance(data) };
            case 'free': return { reply: financeAgent.free(data), card: financeCards.free(data) };
            case 'recurring': {
                const found = findRecurring(data);
                return { reply: recurringText(found), card: recurringCard(found) };
            }
            case 'receivables': return { reply: financeAgent.receivables(data), card: financeCards.receivables(data) };
            case 'history': return { reply: financeAgent.history(data), card: financeCards.history(data) };
            case 'bills': return { reply: financeAgent.bills(data), card: financeCards.bills(data) };
            case 'summary': return { reply: analyticsAgent.describe(data), card: summaryCard(data) };
            case 'unsupported': return { reply: 'В этой версии я могу показать фактические операции и помочь с оплатой счетов.' };
            case 'unsupported_currency': return { reply: 'Платежи доступны только в белорусских рублях (BYN).' };
            case 'invalid_amount': return { reply: 'Укажите сумму в белорусских рублях, например «5000 BYN».' };
            case 'single_payment': return { reply: 'Пока я подготавливаю по одному платежу за раз. Укажите один счёт или одного получателя.' };
            case 'payment': {
                try {
                    const draft = paymentAgent.prepare(data, intent);
                    const risk = riskAgent.check(bank, draft);
                    if (risk.blocked) return { reply: risk.warnings[0] };
                    const { reply, card, warnings } = paymentAgent.review(data, draft);
                    const order = bank.draftPayment(draft);
                    return { reply, card, order: { ...order, warnings: [...warnings, ...(order.warnings ?? [])] } };
                } catch (error) {
                    if (!(error instanceof BankError)) throw error;
                    return { reply: error.message, card: error.card ?? null };
                }
            }
            default: return { reply: 'Могу показать баланс, свободные деньги, ожидаемые поступления, выписку и счета к оплате. Чтобы подготовить тестовый платёж, напишите «Оплати RENT-11».',
                card: { lead: 'Вот что я умею. Нажмите, чтобы спросить:', choices: [
                    { label: 'Баланс', prompt: 'Покажи баланс' }, { label: 'Свободные деньги', prompt: 'Сколько я могу потратить?' },
                    { label: 'Счета к оплате', prompt: 'Какие счета к оплате?' }, { label: 'Кто нам должен', prompt: 'Кто нам должен?' },
                    { label: 'Итоги месяца', prompt: 'Какие расходы за месяц?' }, { label: 'Регулярные платежи', prompt: 'Какие регулярные расходы запланировать на следующий месяц?' },
                    { label: 'Оплатить аренду', prompt: 'Оплати RENT-11' },
                ] } };
        }
    },
};
