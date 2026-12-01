import { randomUUID } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, constants } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { addDemoData } from './demo-data.mjs';
import { formatMoney } from '../public/money.js';
import { migrateBank } from './migrate-bank.mjs';
import { createPushStore } from './push-reminders.mjs';

export class BankError extends Error {
    constructor(message, status = 400) {
        super(message);
        this.status = status;
    }
}

export function openBank() {
    const fixture = fileURLToPath(new URL('../banking-fixtures/banking.sqlite', import.meta.url));
    const filename = process.env.FINPILOT_DB
        ? resolve(process.env.FINPILOT_DB)
        : fileURLToPath(new URL('../.local/banking.sqlite', import.meta.url));
    if (!existsSync(filename)) {
        mkdirSync(dirname(filename), { recursive: true });
        copyFileSync(fixture, filename, constants.COPYFILE_EXCL);
    }
    const db = new DatabaseSync(filename);
    db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    migrateBank(db);

    const company = db.prepare('SELECT * FROM companies WHERE id = ?').get('co_furniture');
    addDemoData(db, company);
    // The demo clock never goes back past the snapshot's own date.
    const fixtureDb = new DatabaseSync(fixture, { readOnly: true });
    const startDate = fixtureDb.prepare('SELECT business_date FROM companies WHERE id = ?').get(company.id).business_date;
    fixtureDb.close();
    const accounts = db.prepare(`SELECT a.id, a.name, b.* FROM accounts a
        JOIN account_balances b ON b.account_id = a.id WHERE a.company_id = ? ORDER BY a.id`);
    const lookupAccount = db.prepare(`SELECT * FROM account_balances WHERE company_id = ? AND account_id = ?`);
    const transactions = db.prepare(`SELECT t.*, p.name AS counterparty_name FROM bank_transactions t
        LEFT JOIN counterparties p ON p.id = t.counterparty_id
        WHERE t.company_id = ? AND t.account_id = ? ORDER BY COALESCE(t.booked_at, t.occurred_at) DESC, t.id DESC`);
    const bills = db.prepare(`SELECT o.*, p.name AS counterparty_name FROM obligations o
        JOIN counterparties p ON p.id = o.counterparty_id WHERE o.company_id = ? AND o.account_id = ?
        ORDER BY o.due_date, o.id`);
    const receivables = db.prepare(`SELECT r.*, p.name AS counterparty_name FROM receivables r
        JOIN counterparties p ON p.id = r.counterparty_id WHERE r.company_id = ? AND r.account_id = ?
        AND r.status IN ('expected', 'overdue') ORDER BY r.expected_date, r.id`);
    const reminderEvents = db.prepare(`
        SELECT o.id AS event_id, 'due' AS type, o.account_id, o.document_ref, o.due_date AS date,
               o.amount_minor - o.settled_minor AS amount_minor, o.status, p.name AS counterparty_name
        FROM obligations o JOIN counterparties p ON p.id = o.counterparty_id
        WHERE o.company_id = ? AND o.status IN ('open', 'partially_paid')
        UNION ALL
        SELECT r.id, 'expected' AS type, r.account_id, r.document_ref, r.expected_date AS date,
               r.amount_minor, r.status, p.name AS counterparty_name
        FROM receivables r JOIN counterparties p ON p.id = r.counterparty_id
        WHERE r.company_id = ? AND r.status IN ('expected', 'overdue')
        ORDER BY date, event_id`);
    const payees = db.prepare(`SELECT id, name, kind FROM counterparties
        WHERE company_id = ? AND bank_details_ref IS NOT NULL ORDER BY name`);
    const orders = db.prepare(`SELECT o.*, p.name AS counterparty_name FROM payment_orders o
        JOIN counterparties p ON p.id = o.counterparty_id
        WHERE o.company_id = ? AND o.account_id = ? ORDER BY o.created_at DESC, o.id DESC`);
    const exactMatch = db.prepare(`SELECT id FROM bank_transactions WHERE account_id = ? AND counterparty_id = ?
        AND document_ref = ? AND amount_minor < 0 AND status = 'booked' LIMIT 1`);
    const amountMatch = db.prepare(`SELECT id FROM bank_transactions WHERE account_id = ? AND counterparty_id = ?
        AND amount_minor = ? AND status = 'booked' LIMIT 1`);
    const knownPayee = db.prepare(`SELECT id FROM bank_transactions WHERE account_id = ? AND counterparty_id = ?
        AND amount_minor < 0 AND status = 'booked' LIMIT 1`);
    const billById = db.prepare(`SELECT * FROM obligations WHERE company_id = ? AND account_id = ? AND id = ?`);
    const orderById = db.prepare(`SELECT o.*, p.name AS counterparty_name FROM payment_orders o
        JOIN counterparties p ON p.id = o.counterparty_id WHERE o.company_id = ? AND o.id = ?`);
    const draftByBill = db.prepare(`SELECT id FROM payment_orders WHERE company_id = ? AND account_id = ?
        AND obligation_id = ? AND status = 'draft' AND amount_minor = ? LIMIT 1`);
    const dueReceipts = db.prepare(`SELECT r.*, p.name AS counterparty_name FROM receivables r
        JOIN counterparties p ON p.id = r.counterparty_id
        WHERE r.company_id = ? AND r.status = 'expected' AND r.expected_date <= ? ORDER BY r.expected_date, r.id`);

    // Expected client payments arrive in full on their date, as the demo assumes; each becomes a statement entry.
    function settleReceipts() {
        const arrived = dueReceipts.all(company.id, company.business_date);
        if (!arrived.length) return [];
        db.exec('BEGIN IMMEDIATE');
        try {
            for (const receipt of arrived) {
                const transactionId = `txn_${randomUUID()}`;
                db.prepare(`INSERT INTO bank_transactions
                  (id, company_id, account_id, counterparty_id, bank_reference, occurred_at, booked_at, booking_date,
                   amount_minor, status, category, description, document_ref)
                  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', 'sales', ?, ?)`).run(transactionId, company.id, receipt.account_id,
                    receipt.counterparty_id, `demo_receipt_${receipt.id}`, `${receipt.expected_date}T09:00:00Z`, `${receipt.expected_date}T09:05:00Z`,
                    receipt.expected_date, receipt.amount_minor, `Оплата по ${receipt.document_ref}`, receipt.document_ref);
                db.prepare("UPDATE receivables SET status = 'received', booked_transaction_id = ? WHERE id = ?").run(transactionId, receipt.id);
            }
            db.exec('COMMIT');
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
        return arrived;
    }

    function account(id) {
        const result = lookupAccount.get(company.id, id);
        if (!result) throw new BankError('Счёт не найден.', 404);
        return result;
    }

    function inspect(draft) {
        const balance = account(draft.account_id).available_balance_minor;
        const warnings = [];
        if (draft.obligation_id) {
            const bill = billById.get(company.id, draft.account_id, draft.obligation_id);
            if (!bill || !['open', 'partially_paid'].includes(bill.status)) {
                return { blocked: true, warnings: ['Этот счёт уже оплачен или отменён.'] };
            }
            if (draft.amount_minor > bill.amount_minor - bill.settled_minor) {
                return { blocked: true, warnings: ['Сумма превышает неоплаченную часть счёта.'] };
            }
        } else if (draft.document_ref && exactMatch.get(draft.account_id, draft.counterparty_id, draft.document_ref)) {
            return { blocked: true, warnings: ['В выписке уже есть списание по этому документу.'] };
        }
        if (draft.amount_minor > balance) return { blocked: true, warnings: ['Недостаточно доступных средств.'] };
        if (!knownPayee.get(draft.account_id, draft.counterparty_id)) warnings.push('Первый платёж этому получателю с выбранного счёта.');
        if (amountMatch.get(draft.account_id, draft.counterparty_id, -draft.amount_minor)) {
            warnings.push('В выписке есть платёж этому получателю на ту же сумму. Проверьте назначение.');
        }
        return { blocked: false, warnings };
    }

    function decorate(order) {
        return order.status === 'draft' ? { ...order, ...inspect(order) } : order;
    }

    function draftPayment(draft) {
        if (!Number.isSafeInteger(draft.amount_minor) || draft.amount_minor <= 0) {
            throw new BankError('Укажите положительную сумму платежа.');
        }
        const risk = inspect(draft);
        if (risk.blocked) throw new BankError(risk.warnings[0], 409);
        const existing = draft.obligation_id && draftByBill.get(company.id, draft.account_id, draft.obligation_id, draft.amount_minor);
        if (existing) return decorate(orderById.get(company.id, existing.id));
        const id = `order_${randomUUID()}`;
        db.prepare(`INSERT INTO payment_orders
          (id, company_id, account_id, counterparty_id, obligation_id, document_ref, amount_minor, created_at, status, idempotency_key)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'draft', ?)`).run(id, company.id, draft.account_id, draft.counterparty_id,
            draft.obligation_id, draft.document_ref, draft.amount_minor, new Date().toISOString(), id);
        return decorate(orderById.get(company.id, id));
    }

    function draftPayments(accountId, drafts) {
        if (drafts.some(({ account_id }) => account_id !== accountId)) {
            throw new BankError('Поручения должны относиться к выбранному счёту.');
        }
        db.exec('BEGIN IMMEDIATE');
        try {
            const available = account(accountId).available_balance_minor;
            const total = drafts.reduce((sum, { amount_minor }) => sum + amount_minor, 0);
            if (total > available) {
                throw new BankError(`На все платежи нужно ${formatMoney(total)}, а доступно ${formatMoney(available)}. Выберите, какие платежи подготовить.`, 409);
            }
            const orders = drafts.map(draftPayment);
            db.exec('COMMIT');
            return { orders, total, remaining: available - total };
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }

    function confirm(id) {
        db.exec('BEGIN IMMEDIATE');
        try {
            const order = orderById.get(company.id, id);
            if (!order) throw new BankError('Платёжное поручение не найдено.', 404);
            if (order.status === 'booked') {
                db.exec('COMMIT');
                return order;
            }
            if (order.status !== 'draft') throw new BankError('Подтвердить можно только черновик.', 409);
            const risk = inspect(order);
            if (risk.blocked) throw new BankError(risk.warnings[0], 409);
            const transactionId = `txn_${randomUUID()}`;
            const at = new Date().toISOString();
            const bill = order.obligation_id && billById.get(company.id, order.account_id, order.obligation_id);
            db.prepare(`INSERT INTO bank_transactions
              (id, company_id, account_id, counterparty_id, bank_reference, occurred_at, booked_at, booking_date,
               amount_minor, status, category, description, document_ref)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'booked', ?, ?, ?)`).run(transactionId, company.id, order.account_id,
                order.counterparty_id, `demo_${order.id}`, at, at, company.business_date, -order.amount_minor,
                bill?.category ?? 'supplies', order.document_ref ? `Оплата ${order.document_ref}` : `Перевод · ${order.counterparty_name}`,
                order.document_ref);
            if (bill) {
                const settled = bill.settled_minor + order.amount_minor;
                db.prepare('UPDATE obligations SET settled_minor = ?, status = ? WHERE id = ?')
                    .run(settled, settled === bill.amount_minor ? 'paid' : 'partially_paid', bill.id);
            }
            db.prepare("UPDATE payment_orders SET status = 'booked', booked_transaction_id = ? WHERE id = ?").run(transactionId, id);
            db.exec('COMMIT');
            return orderById.get(company.id, id);
        } catch (error) {
            db.exec('ROLLBACK');
            throw error;
        }
    }

    return {
        company, account, reminderEvents: () => reminderEvents.all(company.id, company.id), push: createPushStore(db),
        snapshot(accountId) {
            account(accountId);
            return {
                company, accounts: accounts.all(company.id), accountId,
                transactions: transactions.all(company.id, accountId),
                bills: bills.all(company.id, accountId),
                receivables: receivables.all(company.id, accountId),
                orders: orders.all(company.id, accountId).map(decorate),
                payees: payees.all(company.id),
            };
        },
        inspect, draftPayment, draftPayments, confirm,
        // Demo clock: the sandbox lives on the company's business date. Going back does not undo what already happened.
        setBusinessDate(date) {
            if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(`${date}T00:00:00Z`))) {
                throw new BankError('Некорректная дата.');
            }
            if (date < startDate) throw new BankError(`Раньше ${startDate.split('-').reverse().join('.')} дату демо не перевести: с этого дня начинаются данные.`);
            db.prepare('UPDATE companies SET business_date = ? WHERE id = ?').run(date, company.id);
            company.business_date = date;
            return { date: company.business_date, receipts: settleReceipts() };
        },
        cancel(id) {
            const updated = db.prepare("UPDATE payment_orders SET status = 'cancelled' WHERE company_id = ? AND id = ? AND status = 'draft'")
                .run(company.id, id);
            if (!updated.changes) throw new BankError('Отменить можно только черновик.', 409);
            return orderById.get(company.id, id);
        },
    };
}
