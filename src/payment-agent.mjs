import { BankError } from './bank.mjs';
import { formatMoney } from '../public/money.js';
import { dateText, financeAgent } from './finance-agent.mjs';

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
const flour = /(?<![а-я])мук[аиуеой]*(?![а-я])/u;

const billLine = (bill) => `• ${bill.document_ref} · ${bill.counterparty_name} · ${formatMoney(outstanding(bill))} · до ${dayLabel(bill.due_date)}`;

function payeesIn(data, target) {
    const exact = data.payees.filter(({ name }) => target.includes(normalize(name)));
    if (exact.length) return exact;
    if (flour.test(target)) return data.payees.filter(({ name }) => flour.test(normalize(name)));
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

// A question the chats draw as a card the user can answer by tapping instead of typing.
const ask = (text, card) => Object.assign(new BankError(text), { card });

function choose(bills, question) {
    throw ask([question, ...bills.map(billLine), 'Напишите, например, «Оплати ' + bills[0].document_ref + '».'].join('\n'), {
        lead: question,
        items: bills.map((bill) => ({ title: bill.counterparty_name, subtitle: `${bill.document_ref} · до ${dateText(bill.due_date)}`,
            amount: formatMoney(outstanding(bill)), prompt: `Оплати ${bill.document_ref}`, action: 'Оплатить' })),
    });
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

        const byCategory = flour.test(target) ? [] :
            open.filter((bill) => labels[bill.category] && target.includes(labels[bill.category]));
        if (byCategory.length === 1) return payBill(data, byCategory[0], amountMinor);
        if (byCategory.length > 1) choose(byCategory, 'Подходит несколько счетов. Какой оплатить?');

        const payees = payeesIn(data, target);
        if (payees.length > 1) {
            throw new BankError(`Подходит несколько получателей: ${payees.map(({ name }) => `«${name}»`).join(', ')}. Уточните, кому платить.`);
        }
        const [payee] = payees;
        if (!payee) {
            const lead = 'Не нашёл такого получателя в справочнике. Новых получателей через чат не добавляю.';
            // The amount stays remembered, so naming a payee from the list completes this payment.
            throw Object.assign(ask([`${lead} Доступны:`, ...data.payees.map(({ name }) => `• ${name}`)].join('\n'), {
                lead, title: 'Получатели из справочника',
                items: data.payees.map(({ name }) => ({ title: name })),
            }), { need: { amountMinor } });
        }
        const payeeBills = open.filter(({ counterparty_id }) => counterparty_id === payee.id);
        if (!amountMinor) {
            if (payeeBills.length === 1) return payBill(data, payeeBills[0], amountMinor);
            if (payeeBills.length > 1) choose(payeeBills, `У получателя «${payee.name}» несколько открытых счетов. Какой оплатить?`);
            throw Object.assign(new BankError(`Какую сумму перевести получателю «${payee.name}»? Например: «25 тысяч BYN».`),
                { need: { target: normalize(payee.name) } });
        }
        return { account_id: data.accountId, counterparty_id: payee.id, obligation_id: null, document_ref: null, amount_minor: amountMinor };
    },
    // What the user checks before confirming: who, what for, how much, and what is left afterwards.
    review(data, draft, purpose) {
        const bill = data.bills.find(({ id }) => id === draft.obligation_id);
        const payee = data.payees.find(({ id }) => id === draft.counterparty_id);
        const position = financeAgent.position(data);
        const funds = financeAgent.freeFunds(position);
        // Paying a bill already counted as due this period does not change free money.
        const counted = position.outflows.some(({ obligation_id, date }) => obligation_id === draft.obligation_id && date <= funds.period_end);
        const freeAfter = funds.free_minor - (draft.obligation_id && counted ? 0 : draft.amount_minor);
        const payeeName = payee?.name ?? bill?.counterparty_name;
        const balanceAfter = position.balance.available_minor - draft.amount_minor;
        const lines = ['Черновик платежа подготовлен:', `• Получатель: ${payeeName}`, `• Назначение: ${purpose}`];
        // Amount and payee are on the order card with the confirm button; this card adds the context.
        const rows = [{ label: 'Назначение', value: purpose }];
        const notes = [];
        if (bill) {
            const overdue = bill.due_date < position.as_of ? ', просрочен' : '';
            lines.push(`• Счёт: ${bill.document_ref} (${categoryNames[bill.category] ?? bill.category}, срок ${dayLabel(bill.due_date)}${overdue})`);
            rows.push({ label: 'Счёт', value: `${bill.document_ref} · ${categoryNames[bill.category] ?? bill.category}` },
                { label: 'Срок', value: `${dateText(bill.due_date)}${overdue}`, tone: overdue ? 'warning' : null });
            const left = outstanding(bill) - draft.amount_minor;
            lines.push(`• Сумма: ${formatMoney(draft.amount_minor)}${left ? ` — частичная оплата, останется ${formatMoney(left)}` : ''}`);
            if (left) rows.push({ label: 'Останется оплатить по счёту', value: formatMoney(left) });
        } else {
            lines.push(`• Сумма: ${formatMoney(draft.amount_minor)} (без счёта к оплате)`);
            notes.push({ tone: 'info', text: 'Платёж без счёта к оплате.' });
        }
        lines.push(`• На счёте «${position.account_name}» после платежа: ${formatMoney(balanceAfter)}`);
        rows.push({ label: 'На счёте после платежа', value: formatMoney(balanceAfter) });
        // Only a payment that eats into money set aside for other bills earns a warning on the card.
        const shortfall = freeAfter < 0 && freeAfter < funds.free_minor
            ? `После платежа на обязательные платежи до ${dateText(funds.period_end)} не хватит ${formatMoney(-freeAfter)}.` : null;
        if (shortfall) {
            lines.push(`• ⚠ ${shortfall}`);
            rows.push({ label: `Не хватит на обязательные платежи до ${dateText(funds.period_end)}`, value: formatMoney(-freeAfter), tone: 'negative' });
        } else if (freeAfter < 0) {
            const text = `Этот счёт уже в плане, но на все обязательные платежи до ${dayLabel(funds.period_end)} не хватает ${formatMoney(-freeAfter)}`;
            lines.push(`• ${text}`);
            notes.push({ tone: 'info', text: `${text}.` });
        } else {
            lines.push(`• Свободно до ${dayLabel(funds.period_end)}: ${formatMoney(freeAfter)}`);
            rows.push({ label: `Свободно до ${dateText(funds.period_end)}`, value: formatMoney(freeAfter), tone: 'positive' });
        }
        lines.push('Проверьте реквизиты и подтвердите отправку. Без вашего подтверждения платёж не уйдёт.');
        const card = { lead: 'Черновик платежа подготовлен. Подтвердите отправку.', title: 'Что изменится', rows, notes };
        return { reply: lines.join('\n'), card, warnings: shortfall ? [shortfall] : [] };
    },
};
