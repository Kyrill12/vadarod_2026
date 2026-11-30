import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';

const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е').replaceAll('«', '').replaceAll('»', '').trim();
const unpaid = (bill) => ['open', 'partially_paid'].includes(bill.status);
const labels = { rent: 'аренд', payroll: 'зарплат', supplies: 'поставщик', logistics: 'логистик', tax: 'налог' };
const documentNumbers = (text) => text.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? [];

export const financeAgent = {
    snapshot(bank, accountId) {
        return bank.snapshot(accountId);
    },
    balance(data) {
        const account = data.accounts.find(({ id }) => id === data.accountId);
        return `На счёте «${account.name}» доступно ${formatMoney(account.available_balance_minor)}.` +
            (account.held_minor ? ` Банк удерживает ${formatMoney(account.held_minor)}.` : '');
    },
    bills(data) {
        const bills = data.bills.filter(unpaid);
        return bills.length ? ['К оплате:', ...bills.map((bill) =>
            `• ${bill.document_ref} · ${bill.counterparty_name} · ${formatMoney(bill.amount_minor - bill.settled_minor)} · до ${bill.due_date.split('-').reverse().join('.')}`,
        )].join('\n') : 'На этом счёте нет открытых обязательств.';
    },
    history(data) {
        return data.transactions.length ? ['Последние операции:', ...data.transactions.slice(0, 4).map((transaction) =>
            `• ${transaction.description} · ${formatMoney(transaction.amount_minor)}${transaction.status === 'booked' ? '' : ' · ' + (transaction.status === 'pending' ? 'в обработке' : 'отменена')}`,
        )].join('\n') : 'По этому счёту пока нет операций.';
    },
};

export const analyticsAgent = {
    summary(data) {
        const month = data.company.business_date.slice(0, 7);
        const totals = { incoming: 0, outgoing: 0, outstanding: 0 };
        for (const entry of data.transactions) {
            if (entry.status !== 'booked' || !entry.booking_date.startsWith(month)) continue;
            if (entry.amount_minor > 0) totals.incoming += entry.amount_minor;
            else totals.outgoing -= entry.amount_minor;
        }
        for (const bill of data.bills.filter(unpaid)) totals.outstanding += bill.amount_minor - bill.settled_minor;
        return totals;
    },
    describe(data) {
        const summary = this.summary(data);
        return `За текущий месяц поступило ${formatMoney(summary.incoming)}, списано ${formatMoney(summary.outgoing)}. По открытым обязательствам осталось оплатить ${formatMoney(summary.outstanding)}.`;
    },
};

const riskAgent = {
    check(bank, draft) {
        return bank.inspect(draft);
    },
};

const paymentAgent = {
    prepare(data, intent) {
        const target = normalize(intent.target ?? '');
        if (!target) throw new BankError('Укажите номер счёта к оплате или имя получателя.');
        const references = documentNumbers(target);
        const bill = data.bills.find(({ document_ref }) => references.includes(normalize(document_ref)));
        let selectedBill = bill;
        if (references.length && !bill) throw new BankError('Счёт с таким номером не найден на выбранном счёте.');
        if (!selectedBill && !intent.amountMinor) {
            const matches = data.bills.filter((entry) => unpaid(entry) && labels[entry.category] && target.includes(labels[entry.category]));
            if (matches.length === 1) [selectedBill] = matches;
            if (matches.length > 1) throw new BankError('Подходит несколько счетов. Укажите номер документа.');
        }
        if (selectedBill) {
            if (!unpaid(selectedBill)) throw new BankError('Этот счёт уже оплачен или отменён.', 409);
            return { account_id: data.accountId, counterparty_id: selectedBill.counterparty_id, obligation_id: selectedBill.id,
                document_ref: selectedBill.document_ref, amount_minor: intent.amountMinor ?? selectedBill.amount_minor - selectedBill.settled_minor };
        }
        const payee = data.payees.find(({ name }) => target.includes(normalize(name)));
        if (!payee || !intent.amountMinor) {
            throw new BankError('Укажите точный номер документа из списка счетов или сумму и имя получателя из справочника.');
        }
        return { account_id: data.accountId, counterparty_id: payee.id, obligation_id: null, document_ref: null, amount_minor: intent.amountMinor };
    },
};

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
    if (/баланс|остаток|сколько денег/u.test(text)) return { action: 'balance' };
    if (/выписк|истори|операци/u.test(text)) return { action: 'history' };
    if (/расход|поступ|итог|оборот/u.test(text)) return { action: 'summary' };
    if (/обязательств|счета|к оплате|что оплатить/u.test(text)) return { action: 'bills' };
    return null;
}

async function modelIntent(message) {
    if (!process.env.OPENAI_API_KEY) return null;
    try {
        const response = await fetch('https://api.openai.com/v1/responses', {
            method: 'POST', signal: AbortSignal.timeout(8000),
            headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                model: process.env.OPENAI_MODEL || 'gpt-6.2-sol', store: false,
                instructions: 'Classify a Russian banking question. Never infer a payment request. Use unknown for any payment, forecast, mixed, ambiguous or unrelated prompt. Respond using the supplied schema.',
                input: message,
                text: { format: { type: 'json_schema', name: 'chat_intent', strict: true, schema: {
                    type: 'object', additionalProperties: false, required: ['action'],
                    properties: { action: { type: 'string', enum: ['balance', 'history', 'summary', 'bills', 'unknown'] } },
                } } },
            }),
        });
        if (!response.ok) return null;
        const result = await response.json();
        const output = result.output?.flatMap((item) => item.content ?? []).find((item) => item.type === 'output_text');
        return output ? JSON.parse(output.text) : null;
    } catch {
        return null;
    }
}

export const orchestratorAgent = {
    async answer(bank, accountId, message) {
        const data = financeAgent.snapshot(bank, accountId);
        const intent = localIntent(message) ?? await modelIntent(message);
        switch (intent?.action) {
            case 'balance': return { reply: financeAgent.balance(data) };
            case 'history': return { reply: financeAgent.history(data) };
            case 'bills': return { reply: financeAgent.bills(data) };
            case 'summary': return { reply: analyticsAgent.describe(data) };
            case 'unsupported': return { reply: 'В этой версии я могу показать фактические операции и помочь с оплатой счетов.' };
            case 'unsupported_currency': return { reply: 'Платежи доступны только в белорусских рублях (BYN).' };
            case 'invalid_amount': return { reply: 'Укажите сумму в белорусских рублях, например «5000 BYN».' };
            case 'single_payment': return { reply: 'Пока я подготавливаю по одному платежу за раз. Укажите один счёт или одного получателя.' };
            case 'payment': {
                try {
                    const draft = paymentAgent.prepare(data, intent);
                    const risk = riskAgent.check(bank, draft);
                    if (risk.blocked) return { reply: risk.warnings[0] };
                    return { reply: 'Подготовил поручение. Проверьте получателя и сумму, затем подтвердите тестовый платёж.', order: bank.draftPayment(draft) };
                } catch (error) {
                    if (!(error instanceof BankError)) throw error;
                    return { reply: error.message };
                }
            }
            default: return { reply: 'Могу показать баланс, выписку и счета к оплате. Чтобы подготовить тестовый платёж, напишите «Оплати RENT-11».' };
        }
    },
};
