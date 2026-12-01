import { formatMoney } from '../public/money.js';

const unpaid = (bill) => ['open', 'partially_paid'].includes(bill.status);
const committed = (order) => ['scheduled', 'submitted'].includes(order.status);
const byDate = (left, right) => left.date.localeCompare(right.date) || left.id.localeCompare(right.id);
const dayLabel = (date) => date.split('-').reverse().join('.');
const total = (entries) => entries.reduce((sum, entry) => sum + entry.amount_minor, 0);
const dates = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
export const dateText = (date) => dates.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
export const signedMoney = (minor) => `${minor > 0 ? '+' : '−'}${formatMoney(Math.abs(minor))}`;
const categories = { sales: 'Продажи', rent: 'Аренда', payroll: 'Зарплата', supplies: 'Поставщики', logistics: 'Логистика', equipment: 'Оборудование', tax: 'Налоги', fee: 'Комиссия', interest: 'Проценты', transfer: 'Переводы' };

function monthEnd(date) {
    const end = new Date(`${date.slice(0, 7)}-01T00:00:00Z`);
    end.setUTCMonth(end.getUTCMonth() + 1, 0);
    return end.toISOString().slice(0, 10);
}

function payments(count) {
    const tail = count % 10 === 1 && count % 100 !== 11 ? 'платёж'
        : [2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100) ? 'платежа' : 'платежей';
    return `${count} ${tail}`;
}

export const financeAgent = {
    snapshot(bank, accountId) {
        return bank.snapshot(accountId);
    },
    // Money the account holds now, owes and expects, as the simulator consumes it.
    position(data) {
        const asOf = data.company.business_date;
        const account = data.accounts.find(({ id }) => id === data.accountId);
        const bills = new Map(data.bills.map((bill) => [bill.id, bill]));
        const outflows = [];
        const ordered = new Map();
        for (const order of data.orders.filter(committed)) {
            const bill = bills.get(order.obligation_id);
            outflows.push({ id: order.id, source: 'order', obligation_id: order.obligation_id,
                counterparty_id: order.counterparty_id, counterparty_name: order.counterparty_name,
                document_ref: order.document_ref, category: bill?.category ?? null, amount_minor: order.amount_minor,
                date: order.scheduled_date > asOf ? order.scheduled_date : asOf, overdue: false });
            if (bill) ordered.set(bill.id, (ordered.get(bill.id) ?? 0) + order.amount_minor);
        }
        for (const bill of data.bills.filter(unpaid)) {
            // An order already covers part of the bill, so count only what is left.
            const amount = bill.amount_minor - bill.settled_minor - (ordered.get(bill.id) ?? 0);
            if (amount <= 0) continue;
            const overdue = bill.due_date < asOf;
            outflows.push({ id: bill.id, source: 'obligation', obligation_id: bill.id,
                counterparty_id: bill.counterparty_id, counterparty_name: bill.counterparty_name,
                document_ref: bill.document_ref, category: bill.category, amount_minor: amount,
                date: overdue ? asOf : bill.due_date, due_date: bill.due_date, overdue });
        }

        // Incoming pending entries are not available yet; a matching receivable stands for the same money.
        const pending = data.transactions.filter((entry) => entry.status === 'pending' && entry.amount_minor > 0);
        const matched = new Set();
        const inflows = [];
        const overdueInflows = [];
        for (const receipt of data.receivables) {
            const entry = pending.find((transaction) => !matched.has(transaction.id)
                && transaction.counterparty_id === receipt.counterparty_id && transaction.document_ref === receipt.document_ref);
            if (entry) matched.add(entry.id);
            const overdue = !entry && (receipt.status === 'overdue' || receipt.expected_date < asOf);
            (overdue ? overdueInflows : inflows).push({ id: receipt.id, source: 'receivable',
                counterparty_id: receipt.counterparty_id, counterparty_name: receipt.counterparty_name,
                document_ref: receipt.document_ref, amount_minor: receipt.amount_minor,
                date: receipt.expected_date > asOf ? receipt.expected_date : asOf, expected_date: receipt.expected_date,
                status: overdue ? 'overdue' : 'expected', pending_transaction_id: entry?.id ?? null });
        }
        for (const entry of pending.filter(({ id }) => !matched.has(id))) {
            inflows.push({ id: entry.id, source: 'pending_transaction', counterparty_id: entry.counterparty_id,
                counterparty_name: entry.counterparty_name, document_ref: entry.document_ref, amount_minor: entry.amount_minor,
                date: asOf, expected_date: asOf, status: 'expected', pending_transaction_id: entry.id });
        }

        return {
            company_id: data.company.id, account_id: data.accountId, account_name: account.name,
            as_of: asOf, period_end: monthEnd(asOf), currency: 'BYN',
            balance: { booked_minor: account.booked_balance_minor, held_minor: account.held_minor,
                available_minor: account.available_balance_minor },
            outflows: outflows.sort(byDate), inflows: inflows.sort(byDate), overdue_inflows: overdueInflows.sort(byDate),
        };
    },
    // Free money until the period end: available balance minus everything due, expected receipts excluded.
    freeFunds(position) {
        const due = position.outflows.filter(({ date }) => date <= position.period_end);
        const due_minor = total(due);
        return { period_end: position.period_end, available_minor: position.balance.available_minor,
            due_minor, due_count: due.length, free_minor: position.balance.available_minor - due_minor,
            expected_minor: total(position.inflows.filter(({ date }) => date <= position.period_end)) };
    },
    balance(data) {
        const account = data.accounts.find(({ id }) => id === data.accountId);
        return `На счёте «${account.name}» доступно ${formatMoney(account.available_balance_minor)}.` +
            (account.held_minor ? ` Банк удерживает ${formatMoney(account.held_minor)}.` : '');
    },
    free(data) {
        const position = this.position(data);
        const funds = this.freeFunds(position);
        const lines = [`На счёте «${position.account_name}» доступно ${formatMoney(funds.available_minor)}.`];
        if (!funds.due_count) lines.push(`До ${dayLabel(funds.period_end)} обязательных платежей нет.`);
        else lines.push(`До ${dayLabel(funds.period_end)} нужно оплатить ${formatMoney(funds.due_minor)} (${payments(funds.due_count)}).`);
        lines.push(funds.free_minor >= 0 ? `Свободно ${formatMoney(funds.free_minor)}.`
            : `На обязательные платежи не хватает ${formatMoney(-funds.free_minor)}.`);
        if (funds.expected_minor) lines.push(`Ожидается поступление ${formatMoney(funds.expected_minor)}. Тратить его можно после зачисления.`);
        if (position.overdue_inflows.length) {
            lines.push(`Клиенты просрочили оплату на ${formatMoney(total(position.overdue_inflows))}. На эти деньги не рассчитываю.`);
        }
        return lines.join('\n');
    },
    receivables(data) {
        const position = this.position(data);
        const line = (entry) => `• ${entry.document_ref} · ${entry.counterparty_name} · ${formatMoney(entry.amount_minor)} · ` +
            (entry.status === 'overdue' ? `просрочено с ${dayLabel(entry.expected_date)}`
                : entry.pending_transaction_id ? 'в обработке банком' : `ожидается ${dayLabel(entry.expected_date)}`);
        const inflows = position.inflows.filter(({ source }) => source === 'receivable');
        if (!inflows.length && !position.overdue_inflows.length) return 'На этот счёт поступлений не ожидается.';
        return [
            ...(inflows.length ? ['Ожидаемые поступления:', ...inflows.map(line)] : []),
            ...(position.overdue_inflows.length ? ['Просроченные:', ...position.overdue_inflows.map(line)] : []),
        ].join('\n');
    },
    bills(data) {
        const bills = data.bills.filter(unpaid);
        return bills.length ? ['К оплате:', ...bills.map((bill) =>
            `• ${bill.document_ref} · ${bill.counterparty_name} · ${formatMoney(bill.amount_minor - bill.settled_minor)} · до ${dayLabel(bill.due_date)}`,
        )].join('\n') : 'На этом счёте нет открытых обязательств.';
    },
    history(data) {
        return data.transactions.length ? ['Последние операции:', ...data.transactions.slice(0, 4).map((transaction) =>
            `• ${transaction.description} · ${formatMoney(transaction.amount_minor)}${transaction.status === 'booked' ? '' : ' · ' + (transaction.status === 'pending' ? 'в обработке' : 'отменена')}`,
        )].join('\n') : 'По этому счёту пока нет операций.';
    },
};

// Chat cards: the same answers as structured blocks the web and mobile chats draw. Money comes preformatted.
export const financeCards = {
    balance(data) {
        const account = data.accounts.find(({ id }) => id === data.accountId);
        return {
            lead: `Баланс счёта «${account.name}».`,
            hero: { label: 'Доступно', value: formatMoney(account.available_balance_minor) },
            rows: account.held_minor ? [
                { label: 'Учтённый остаток', value: formatMoney(account.booked_balance_minor) },
                { label: 'Удержано банком', value: `−${formatMoney(account.held_minor)}`, tone: 'warning' },
            ] : [],
        };
    },
    free(data) {
        const position = financeAgent.position(data);
        const funds = financeAgent.freeFunds(position);
        const notes = [];
        if (funds.expected_minor) notes.push({ tone: 'info', text: `Ожидается поступление ${formatMoney(funds.expected_minor)}. Тратить его можно после зачисления.` });
        if (position.overdue_inflows.length) {
            notes.push({ tone: 'warning', text: `Клиенты просрочили оплату на ${formatMoney(total(position.overdue_inflows))}. На эти деньги не рассчитываю.` });
        }
        return {
            lead: 'Посчитал, сколько денег свободно с учётом обязательных платежей.',
            title: `До ${dateText(funds.period_end)}`,
            hero: funds.free_minor >= 0
                ? { label: 'Свободно', value: formatMoney(funds.free_minor), tone: 'positive' }
                : { label: 'Не хватает на обязательные платежи', value: formatMoney(-funds.free_minor), tone: 'negative' },
            rows: [
                { label: 'На счёте', value: formatMoney(funds.available_minor) },
                { label: funds.due_count ? `Обязательные платежи (${funds.due_count})` : 'Обязательных платежей нет',
                    value: funds.due_count ? `−${formatMoney(funds.due_minor)}` : '—', tone: funds.due_count ? 'negative' : null },
            ],
            notes,
        };
    },
    receivables(data) {
        const position = financeAgent.position(data);
        const inflows = position.inflows.filter(({ source }) => source === 'receivable');
        const item = (entry) => ({
            title: entry.counterparty_name, subtitle: entry.document_ref, amount: signedMoney(entry.amount_minor), tone: 'positive',
            badge: entry.status === 'overdue' ? { text: `просрочено с ${dateText(entry.expected_date)}`, tone: 'warning' }
                : entry.pending_transaction_id ? { text: 'в обработке банком', tone: 'info' }
                    : { text: `ожидается ${dateText(entry.expected_date)}`, tone: 'info' },
        });
        if (!inflows.length && !position.overdue_inflows.length) return null;
        return { lead: 'Вот кто должен перевести деньги на этот счёт.', title: 'Ожидаемые поступления',
            items: [...inflows, ...position.overdue_inflows].map(item) };
    },
    bills(data) {
        const bills = data.bills.filter(unpaid);
        if (!bills.length) return null;
        const asOf = data.company.business_date;
        return {
            lead: `Открытых счетов: ${bills.length}.`,
            title: 'Счета к оплате',
            items: bills.map((bill) => ({
                title: bill.counterparty_name, subtitle: `${bill.document_ref} · до ${dateText(bill.due_date)}`,
                amount: formatMoney(bill.amount_minor - bill.settled_minor),
                badge: bill.due_date < asOf ? { text: 'просрочен', tone: 'warning' }
                    : bill.settled_minor ? { text: 'оплачен частично', tone: 'info' } : null,
                prompt: `Оплати ${bill.document_ref}`, action: 'Оплатить',
            })),
            rows: [{ label: 'Итого к оплате', value: formatMoney(bills.reduce((sum, bill) => sum + bill.amount_minor - bill.settled_minor, 0)) }],
        };
    },
    history(data) {
        if (!data.transactions.length) return null;
        return {
            lead: 'Последние операции по счёту.',
            title: 'Выписка',
            items: data.transactions.slice(0, 5).map((entry) => ({
                title: entry.description,
                subtitle: `${categories[entry.category] ?? entry.category} · ${dateText(entry.booking_date ?? entry.occurred_at)}`,
                amount: signedMoney(entry.amount_minor), tone: entry.amount_minor > 0 && entry.status === 'booked' ? 'positive' : null,
                badge: { pending: { text: 'в обработке', tone: 'info' }, cancelled: { text: 'отменена', tone: 'warning' } }[entry.status] ?? null,
            })),
        };
    },
};
