// Extra synthetic data for the pitch, added once to the working copy of the bank (never to banking-fixtures).
// Dates are counted from the business date at the moment of adding, so a database whose clock already moved
// still gets a payment due in a few days and a receipt that arrives three days later.
const dayMs = 86_400_000;
const shift = (date, days) => new Date(Date.parse(`${date}T00:00:00Z`) + days * dayMs).toISOString().slice(0, 10);

const counterparties = [
    ['cp_demo_interior', 'Демо Интерьер', 'customer', null],
    ['cp_demo_salon', 'Демо Мебельный салон', 'customer', null],
    ['cp_demo_fabric', 'Демо Ткани', 'supplier', 'demo_payee_fabric'],
    ['cp_demo_trans', 'Демо Транс', 'supplier', 'demo_payee_trans'],
];

// [id, counterparty, days from the business date, BYN, category, description, document]
const history = [
    ['txn_demo_01', 'cp_demo_fabric', -40, -34500, 'supplies', 'Ткань для обивки', 'FAB-201'],
    ['txn_demo_02', 'cp_demo_interior', -33, 142000, 'sales', 'Оплата заказа интерьера', 'INT-31'],
    ['txn_demo_03', 'cp_demo_trans', -26, -12800, 'logistics', 'Перевозка мебели клиенту', 'TR-118'],
    ['txn_demo_04', 'cp_equipment', -19, -58000, 'equipment', 'Покупка фрезерного станка', 'EQ-07'],
    ['txn_demo_05', 'cp_demo_salon', -12, 96500, 'sales', 'Оплата партии стульев', 'SALON-44'],
    ['txn_demo_06', 'cp_demo_fabric', -9, -41200, 'supplies', 'Ткань и поролон', 'FAB-214'],
    ['txn_demo_07', 'cp_demo_trans', -6, -15300, 'logistics', 'Доставка в салон', 'TR-131'],
    ['txn_demo_08', 'cp_demo_interior', -3, 78000, 'sales', 'Предоплата за кухню', 'INT-36'],
];

// Money the bank holds back: it is still on the account but not available.
const holds = [
    ['txn_demo_hold_card', null, -8400, 'fee', 'Заблокировано по корпоративной карте', null],
    ['txn_demo_hold_order', 'cp_equipment', -25000, 'equipment', 'Платёж в обработке банком (заморожено)', 'EQ-08'],
];

const receivables = [
    ['rec_demo_interior', 'cp_demo_interior', 'INT-40', 120000, 3],
    ['rec_demo_salon', 'cp_demo_salon', 'SALON-51', 64000, 8],
];

const obligations = [
    ['obl_demo_trans', 'cp_demo_trans', 'TR-140', 'logistics', 18600, 2],
    ['obl_demo_fabric', 'cp_demo_fabric', 'FAB-230', 'supplies', 46300, 5],
    ['obl_demo_tax', 'cp_tax', 'TAX-1206', 'tax', 32000, 6],
];

export function addDemoData(db, company, accountId = 'acc_main') {
    db.exec('CREATE TABLE IF NOT EXISTS demo_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) STRICT');
    if (db.prepare("SELECT 1 FROM demo_meta WHERE key = 'extra_v1'").get()) return;
    const today = company.business_date;
    db.exec('BEGIN IMMEDIATE');
    try {
        const addPayee = db.prepare('INSERT OR IGNORE INTO counterparties (id, company_id, name, kind, bank_details_ref) VALUES (?, ?, ?, ?, ?)');
        for (const [id, name, kind, details] of counterparties) addPayee.run(id, company.id, name, kind, details);

        const addEntry = db.prepare(`INSERT OR IGNORE INTO bank_transactions
            (id, company_id, account_id, counterparty_id, bank_reference, occurred_at, booked_at, booking_date,
             amount_minor, status, category, description, document_ref) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
        for (const [id, payee, days, rubles, category, description, document] of history) {
            const date = shift(today, days);
            addEntry.run(id, company.id, accountId, payee, `demo_extra_${id}`, `${date}T08:30:00Z`, `${date}T08:40:00Z`, date,
                rubles * 100, 'booked', category, description, document);
        }
        for (const [id, payee, rubles, category, description, document] of holds) {
            addEntry.run(id, company.id, accountId, payee, `demo_extra_${id}`, `${today}T07:00:00Z`, null, null,
                rubles * 100, 'pending', category, description, document);
        }

        const addReceipt = db.prepare(`INSERT OR IGNORE INTO receivables
            (id, company_id, account_id, counterparty_id, document_ref, amount_minor, expected_date, status, booked_transaction_id)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'expected', NULL)`);
        for (const [id, payee, document, rubles, days] of receivables) {
            addReceipt.run(id, company.id, accountId, payee, document, rubles * 100, shift(today, days));
        }

        const addBill = db.prepare(`INSERT OR IGNORE INTO obligations
            (id, company_id, account_id, counterparty_id, document_ref, category, amount_minor, settled_minor, created_date, due_date, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 'open')`);
        for (const [id, payee, document, category, rubles, days] of obligations) {
            addBill.run(id, company.id, accountId, payee, document, category, rubles * 100, today, shift(today, days));
        }

        db.prepare("INSERT INTO demo_meta (key, value) VALUES ('extra_v1', ?)").run(today);
        db.exec('COMMIT');
    } catch (error) {
        db.exec('ROLLBACK');
        throw error;
    }
}
