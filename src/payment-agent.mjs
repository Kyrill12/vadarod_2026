import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';
import { financeAgent } from './finance-agent.mjs';

const normalize = (text) => text.toLowerCase().replaceAll('ё', 'е').replaceAll('«', '').replaceAll('»', '').trim();
const unpaid = (bill) => ['open', 'partially_paid'].includes(bill.status);
const outstanding = (bill) => bill.amount_minor - bill.settled_minor;
const dayLabel = (date) => date.split('-').reverse().join('.');
const documentNumbers = (text) => text.match(/[a-z0-9]+(?:-[a-z0-9]+)+/g) ?? [];
const labels = { rent: 'аренд', payroll: 'зарплат', supplies: 'поставщик', logistics: 'логистик', tax: 'налог' };
const categoryNames = { rent: 'аренда', payroll: 'зарплата', supplies: 'поставщики', logistics: 'логистика', tax: 'налоги' };
// Words shared by many payee names say nothing about which payee is meant.
const commonWords = new Set(['демо', 'проект', 'условный', 'получатель', 'зарплатный']);
const stem = (word) => word.slice(0, Math.max(4, word.length - 2));

const billLine = (bill) => `• ${bill.document_ref} · ${bill.counterparty_name} · ${formatMoney(outstanding(bill))} · до ${dayLabel(bill.due_date)}`;

function payeesIn(data, target) {
    const exact = data.payees.filter(({ name }) => target.includes(normalize(name)));
    if (exact.length) return exact;
    const words = target.split(/[^a-zа-я0-9-]+/u);
    return data.payees.filter(({ name }) => normalize(name).split(/\s+/u)
        .some((word) => word.length >= 5 && !commonWords.has(word) && words.some((said) => said.startsWith(stem(word)))));
}

function payBill(data, bill, amountMinor) {
    if (!unpaid(bill)) throw new BankError(`Счёт ${bill.document_ref} уже оплачен или отменён.`, 409);
    const due = outstanding(bill);
    if (amountMinor > due) {
        throw new BankError(`По счёту ${bill.document_ref} осталось оплатить ${formatMoney(due)}, а указано ${formatMoney(amountMinor)}. ` +
            `Чтобы оплатить остаток, напишите «Оплати ${bill.document_ref}».`, 409);
    }
    return { account_id: data.accountId, counterparty_id: bill.counterparty_id, obligation_id: bill.id,
        document_ref: bill.document_ref, amount_minor: amountMinor ?? due };
}

function choose(bills, question) {
    throw new BankError([question, ...bills.map(billLine), 'Напишите, например, «Оплати ' + bills[0].document_ref + '».'].join('\n'));
}

export const paymentAgent = {
    // Finds what to pay from the most exact clue to the vaguest one and asks instead of guessing.
    prepare(data, intent) {
        const target = normalize(intent.target ?? '');
        if (!target) throw new BankError('Укажите номер счёта к оплате или имя получателя.');
        const { amountMinor } = intent;
        const open = data.bills.filter(unpaid);

        const references = documentNumbers(target);
        if (references.length) {
            const bill = data.bills.find(({ document_ref }) => references.includes(normalize(document_ref)));
            if (!bill) {
                if (!open.length) throw new BankError('Счёт с таким номером не найден, а открытых счетов на этом счёте нет.');
                choose(open, 'Счёт с таким номером не найден на выбранном счёте. Открытые счета:');
            }
            return payBill(data, bill, amountMinor);
        }

        const byCategory = open.filter((bill) => labels[bill.category] && target.includes(labels[bill.category]));
        if (byCategory.length === 1) return payBill(data, byCategory[0], amountMinor);
        if (byCategory.length > 1) choose(byCategory, 'Подходит несколько счетов. Какой оплатить?');

        const payees = payeesIn(data, target);
        if (payees.length > 1) {
            throw new BankError(`Подходит несколько получателей: ${payees.map(({ name }) => `«${name}»`).join(', ')}. Уточните, кому платить.`);
        }
        const [payee] = payees;
        if (!payee) {
            throw new BankError(['Не нашёл такого получателя в справочнике. Новых получателей через чат не добавляю. Доступны:',
                ...data.payees.map(({ name }) => `• ${name}`)].join('\n'));
        }
        const payeeBills = open.filter(({ counterparty_id }) => counterparty_id === payee.id);
        if (!amountMinor) {
            if (payeeBills.length === 1) return payBill(data, payeeBills[0], amountMinor);
            if (payeeBills.length > 1) choose(payeeBills, `У получателя «${payee.name}» несколько открытых счетов. Какой оплатить?`);
            throw new BankError(`Какую сумму перевести получателю «${payee.name}»? Например: «Переведи 25 тысяч BYN ${payee.name}».`);
        }
        return { account_id: data.accountId, counterparty_id: payee.id, obligation_id: null, document_ref: null, amount_minor: amountMinor };
    },
    // What the user checks before confirming: who, what for, how much, and what is left afterwards.
    review(data, draft) {
        const bill = data.bills.find(({ id }) => id === draft.obligation_id);
        const payee = data.payees.find(({ id }) => id === draft.counterparty_id);
        const position = financeAgent.position(data);
        const funds = financeAgent.freeFunds(position);
        // Paying a bill already counted as due this period does not change free money.
        const counted = position.outflows.some(({ obligation_id, date }) => obligation_id === draft.obligation_id && date <= funds.period_end);
        const freeAfter = funds.free_minor - (draft.obligation_id && counted ? 0 : draft.amount_minor);
        const lines = ['Подготовил поручение:', `• Получатель: ${payee?.name ?? bill?.counterparty_name}`];
        if (bill) {
            const overdue = bill.due_date < position.as_of ? ', просрочен' : '';
            lines.push(`• Счёт: ${bill.document_ref} (${categoryNames[bill.category] ?? bill.category}, срок ${dayLabel(bill.due_date)}${overdue})`);
            const left = outstanding(bill) - draft.amount_minor;
            lines.push(`• Сумма: ${formatMoney(draft.amount_minor)}${left ? ` — частичная оплата, останется ${formatMoney(left)}` : ''}`);
        } else {
            lines.push(`• Сумма: ${formatMoney(draft.amount_minor)} (без счёта к оплате)`);
        }
        lines.push(`• На счёте «${position.account_name}» после платежа: ${formatMoney(position.balance.available_minor - draft.amount_minor)}`);
        // Only a payment that eats into money set aside for other bills earns a warning on the card.
        const shortfall = freeAfter < 0 && freeAfter < funds.free_minor
            ? `После платежа на обязательные платежи до ${dayLabel(funds.period_end)} не хватит ${formatMoney(-freeAfter)}.` : null;
        if (shortfall) lines.push(`• ⚠ ${shortfall}`);
        else if (freeAfter < 0) lines.push(`• Этот счёт уже в плане, но на все обязательные платежи до ${dayLabel(funds.period_end)} не хватает ${formatMoney(-freeAfter)}`);
        else lines.push(`• Свободно до ${dayLabel(funds.period_end)}: ${formatMoney(freeAfter)}`);
        lines.push('Проверьте данные и подтвердите тестовый платёж.');
        return { reply: lines.join('\n'), warnings: shortfall ? [shortfall] : [] };
    },
};
