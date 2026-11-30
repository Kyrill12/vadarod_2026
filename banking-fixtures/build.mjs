import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const fixtures = new URL('./', import.meta.url);
const readFixture = (name) => readFileSync(new URL(name, fixtures), 'utf8');
const scenarios = JSON.parse(readFixture('scenarios.json'));
const [mode = 'build', filename] = process.argv.slice(2);
const output = filename ? resolve(filename) : fileURLToPath(new URL('banking.sqlite', fixtures));

if (mode !== 'build' && mode !== 'check') {
    throw new Error('Usage: node build.mjs [build|check] [database path]');
}
if (mode === 'build' && existsSync(output)) {
    throw new Error(`Database already exists: ${output}. Choose a new output path or use check.`);
}

function verify(db) {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.deepEqual(db.prepare('SELECT DISTINCT currency FROM accounts').all().map(({ currency }) => currency), ['BYN']);

    const cashflow = scenarios.cashflow_reserve;
    const account = db.prepare('SELECT * FROM account_balances WHERE account_id = ?');
    const startingBalance = account.get(cashflow.account_id).available_balance_minor;
    assert.equal(startingBalance, 80_000_000);

    const obligations = db.prepare('SELECT * FROM open_obligations WHERE account_id = ? ORDER BY due_date, id')
        .all(cashflow.account_id);
    assert.deepEqual(obligations.map(({ id }) => id).sort(), [...cashflow.obligation_ids].sort());
    const receipt = db.prepare('SELECT * FROM receivables WHERE id = ?').get(cashflow.receivable_id);
    assert.equal(receipt.status, 'expected');
    assert.equal(receipt.booked_transaction_id, null);
    assert.equal(receipt.account_id, cashflow.account_id);

    for (const plan of cashflow.projected_plans) {
        const events = obligations.map(({ due_date, outstanding_minor }) => ({
            date: due_date, priority: 1, delta: -outstanding_minor,
        }));
        events.push({ date: receipt.expected_date, priority: 0, delta: receipt.amount_minor });
        if (plan.purchase_date) {
            events.push({ date: plan.purchase_date, priority: 2, delta: -cashflow.optional_purchase.amount_minor });
        }
        events.sort((left, right) => left.date.localeCompare(right.date) || left.priority - right.priority);

        let balance = startingBalance;
        let minimum = balance;
        for (const event of events) {
            assert.ok(event.date >= cashflow.period_start && event.date <= cashflow.period_end);
            balance += event.delta;
            minimum = Math.min(minimum, balance);
        }
        assert.equal(balance, plan.ending_balance_minor, plan.id);
        assert.equal(minimum, plan.minimum_balance_minor, plan.id);
        assert.equal(minimum >= cashflow.minimum_reserve_minor, plan.keeps_reserve, plan.id);
    }

    const preferredPlan = cashflow.projected_plans.find(({ id }) => id === cashflow.expected_preferred_plan_id);
    assert.equal(preferredPlan.keeps_reserve, true);
    assert.equal(preferredPlan.purchase_date, receipt.expected_date);

    const late = scenarios.late_receipt;
    const afterBills = obligations.reduce((balance, bill) => balance - bill.outstanding_minor, startingBalance);
    const afterPurchase = afterBills - cashflow.optional_purchase.amount_minor;
    assert.equal(late.receivable_id, receipt.id);
    assert.equal(afterBills, late.expected.available_after_obligations_before_receipt_minor);
    assert.equal(afterPurchase >= cashflow.minimum_reserve_minor, late.expected.purchase_allowed_before_receipt);
    assert.ok(late.events[0].date > receipt.expected_date && late.events[1].date > late.events[0].date);
    assert.equal(late.events[1].amount_minor, receipt.amount_minor);
    assert.equal(afterPurchase + late.events[1].amount_minor, late.expected.balance_after_purchase_if_receipt_books_minor);

    const duplicate = scenarios.duplicate_payment;
    const getTransaction = db.prepare('SELECT * FROM bank_transactions WHERE id = ?');
    const getOrder = db.prepare('SELECT * FROM payment_orders WHERE id = ?');
    const draft = getOrder.get(duplicate.draft_order_id);
    const match = getTransaction.get(duplicate.matching_transaction_id);
    const sameAmount = getTransaction.get(duplicate.same_amount_other_document_transaction_id);
    assert.equal(draft.status, 'draft');
    assert.equal(match.status, 'booked');
    assert.equal(draft.account_id, match.account_id);
    assert.equal(draft.counterparty_id, match.counterparty_id);
    assert.equal(draft.document_ref, match.document_ref);
    assert.equal(draft.amount_minor, -match.amount_minor);
    assert.equal(match.amount_minor, sameAmount.amount_minor);
    assert.equal(match.counterparty_id, sameAmount.counterparty_id);
    assert.notEqual(match.document_ref, sameAmount.document_ref);

    const edges = scenarios.payment_edge_cases;
    assert.equal(db.prepare('SELECT outstanding_minor FROM open_obligations WHERE id = ?')
        .get(edges.partial_obligation_id).outstanding_minor, edges.outstanding_minor);
    assert.equal(getOrder.get(edges.failed_order_id).status, 'failed');
    assert.equal(db.prepare("SELECT COUNT(*) AS total FROM bank_transactions WHERE counterparty_id = ? AND status = 'booked'")
        .get(edges.unfamiliar_counterparty_id).total, 0);
    const heldAccount = account.get(edges.held_account_id);
    assert.equal(heldAccount.held_minor, edges.held_minor);
    assert.equal(heldAccount.available_balance_minor, edges.available_after_hold_minor);
    assert.equal(account.get(edges.pending_incoming_account_id).available_balance_minor, edges.available_without_pending_credit_minor);
    assert.notEqual(heldAccount.company_id, account.get(edges.pending_incoming_account_id).company_id);
}

const db = mode === 'build' ? new DatabaseSync(':memory:') : new DatabaseSync(output, { readOnly: true });
try {
    if (mode === 'build') {
        db.exec(readFixture('schema.sql'));
        db.exec(readFixture('seed.sql'));
    }
    verify(db);
    if (mode === 'build') {
        db.prepare('VACUUM INTO ?').run(output);
    }
    console.log(`Banking fixtures verified: ${output}`);
} finally {
    db.close();
}
