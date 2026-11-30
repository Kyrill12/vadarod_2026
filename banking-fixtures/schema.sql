PRAGMA foreign_keys = ON;
PRAGMA user_version = 2;

CREATE TABLE companies (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    time_zone TEXT NOT NULL,
    business_date TEXT NOT NULL
) STRICT;

CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id),
    name TEXT NOT NULL,
    currency TEXT NOT NULL CHECK (currency = 'BYN'),
    opening_date TEXT NOT NULL,
    opening_balance_minor INTEGER NOT NULL CHECK (opening_balance_minor >= 0),
    UNIQUE (company_id, id)
) STRICT;

CREATE TABLE counterparties (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL REFERENCES companies(id),
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('customer', 'supplier', 'landlord', 'payroll', 'government')),
    bank_details_ref TEXT,
    UNIQUE (company_id, id)
) STRICT;

CREATE TABLE bank_transactions (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    counterparty_id TEXT,
    bank_reference TEXT NOT NULL,
    occurred_at TEXT NOT NULL,
    booked_at TEXT,
    booking_date TEXT,
    amount_minor INTEGER NOT NULL CHECK (amount_minor <> 0),
    status TEXT NOT NULL CHECK (status IN ('booked', 'pending', 'cancelled')),
    category TEXT NOT NULL CHECK (category IN ('sales', 'rent', 'payroll', 'supplies', 'logistics', 'equipment', 'tax', 'fee', 'interest')),
    description TEXT NOT NULL,
    document_ref TEXT,
    UNIQUE (account_id, bank_reference),
    UNIQUE (company_id, account_id, id),
    FOREIGN KEY (company_id, account_id) REFERENCES accounts(company_id, id),
    FOREIGN KEY (company_id, counterparty_id) REFERENCES counterparties(company_id, id),
    CHECK ((status = 'booked' AND booked_at IS NOT NULL AND booking_date IS NOT NULL)
        OR (status <> 'booked' AND booked_at IS NULL AND booking_date IS NULL))
) STRICT;

CREATE TABLE obligations (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    counterparty_id TEXT NOT NULL,
    document_ref TEXT NOT NULL,
    category TEXT NOT NULL CHECK (category IN ('rent', 'payroll', 'supplies', 'logistics', 'tax')),
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
    settled_minor INTEGER NOT NULL DEFAULT 0 CHECK (settled_minor BETWEEN 0 AND amount_minor),
    created_date TEXT NOT NULL,
    due_date TEXT NOT NULL CHECK (due_date >= created_date),
    status TEXT NOT NULL CHECK (status IN ('open', 'partially_paid', 'paid', 'cancelled')),
    UNIQUE (company_id, counterparty_id, document_ref),
    UNIQUE (company_id, account_id, id),
    FOREIGN KEY (company_id, account_id) REFERENCES accounts(company_id, id),
    FOREIGN KEY (company_id, counterparty_id) REFERENCES counterparties(company_id, id),
    CHECK ((status = 'open' AND settled_minor = 0)
        OR (status = 'partially_paid' AND settled_minor > 0 AND settled_minor < amount_minor)
        OR (status = 'paid' AND settled_minor = amount_minor)
        OR (status = 'cancelled' AND settled_minor < amount_minor))
) STRICT;

CREATE TABLE receivables (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    counterparty_id TEXT NOT NULL,
    document_ref TEXT NOT NULL,
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
    expected_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('expected', 'overdue', 'received', 'cancelled')),
    booked_transaction_id TEXT,
    UNIQUE (company_id, counterparty_id, document_ref),
    UNIQUE (booked_transaction_id),
    FOREIGN KEY (company_id, account_id) REFERENCES accounts(company_id, id),
    FOREIGN KEY (company_id, counterparty_id) REFERENCES counterparties(company_id, id),
    FOREIGN KEY (company_id, account_id, booked_transaction_id) REFERENCES bank_transactions(company_id, account_id, id),
    CHECK ((status = 'received') = (booked_transaction_id IS NOT NULL))
) STRICT;

CREATE TABLE payment_orders (
    id TEXT PRIMARY KEY,
    company_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    counterparty_id TEXT NOT NULL,
    obligation_id TEXT,
    document_ref TEXT,
    amount_minor INTEGER NOT NULL CHECK (amount_minor > 0),
    created_at TEXT NOT NULL,
    scheduled_date TEXT,
    status TEXT NOT NULL CHECK (status IN ('draft', 'scheduled', 'submitted', 'booked', 'failed', 'cancelled')),
    idempotency_key TEXT NOT NULL,
    booked_transaction_id TEXT,
    failure_code TEXT,
    UNIQUE (company_id, idempotency_key),
    UNIQUE (booked_transaction_id),
    FOREIGN KEY (company_id, account_id) REFERENCES accounts(company_id, id),
    FOREIGN KEY (company_id, counterparty_id) REFERENCES counterparties(company_id, id),
    FOREIGN KEY (company_id, account_id, obligation_id) REFERENCES obligations(company_id, account_id, id),
    FOREIGN KEY (company_id, account_id, booked_transaction_id) REFERENCES bank_transactions(company_id, account_id, id),
    CHECK (status <> 'scheduled' OR scheduled_date IS NOT NULL),
    CHECK ((status = 'booked') = (booked_transaction_id IS NOT NULL)),
    CHECK ((status = 'failed') = (failure_code IS NOT NULL))
) STRICT;

CREATE INDEX transactions_by_account_date ON bank_transactions(account_id, booking_date, id);
CREATE INDEX transactions_by_counterparty ON bank_transactions(company_id, counterparty_id, amount_minor, booked_at);
CREATE INDEX obligations_by_account_due ON obligations(account_id, due_date);
CREATE INDEX receivables_by_account_date ON receivables(account_id, expected_date);
CREATE INDEX orders_by_account_status ON payment_orders(account_id, status, scheduled_date);

CREATE VIEW account_balances AS
WITH activity AS (
    SELECT account_id,
           SUM(CASE WHEN status = 'booked' THEN amount_minor ELSE 0 END) AS booked_delta_minor,
           SUM(CASE WHEN status = 'pending' AND amount_minor < 0 THEN -amount_minor ELSE 0 END) AS held_minor
    FROM bank_transactions
    GROUP BY account_id
)
SELECT accounts.id AS account_id, company_id, currency,
       opening_balance_minor + COALESCE(booked_delta_minor, 0) AS booked_balance_minor,
       COALESCE(held_minor, 0) AS held_minor,
       opening_balance_minor + COALESCE(booked_delta_minor, 0) - COALESCE(held_minor, 0) AS available_balance_minor
FROM accounts LEFT JOIN activity ON activity.account_id = accounts.id;

CREATE VIEW open_obligations AS
SELECT id, company_id, account_id, counterparty_id, document_ref, category, due_date,
       amount_minor - settled_minor AS outstanding_minor
FROM obligations
WHERE status IN ('open', 'partially_paid');
