BEGIN;

INSERT INTO companies (id, name, time_zone, business_date) VALUES
    ('co_furniture', 'Демо Мебель', 'Europe/Moscow', '2026-11-20'),
    ('co_print', 'Демо Печать', 'Europe/Moscow', '2026-11-20');

INSERT INTO accounts (id, company_id, name, currency, opening_date, opening_balance_minor) VALUES
    ('acc_main', 'co_furniture', 'Основной расчётный счёт', 'BYN', '2026-09-01', 30099500),
    ('acc_reserve', 'co_furniture', 'Резервный счёт', 'BYN', '2026-09-01', 12000000),
    ('acc_print', 'co_print', 'Основной расчётный счёт', 'BYN', '2026-11-01', 3850000);

-- bank_details_ref is a virtual payee token, never a real bank account number.
INSERT INTO counterparties (id, company_id, name, kind, bank_details_ref) VALUES
    ('cp_retail', 'co_furniture', 'Демо Ритейл', 'customer', NULL),
    ('cp_studio', 'co_furniture', 'Демо Студия', 'customer', NULL),
    ('cp_landlord', 'co_furniture', 'Демо Аренда', 'landlord', 'demo_payee_rent'),
    ('cp_payroll', 'co_furniture', 'Зарплатный проект', 'payroll', 'demo_payee_payroll'),
    ('cp_wood', 'co_furniture', 'Демо Снабжение', 'supplier', 'demo_payee_wood'),
    ('cp_flour', 'co_furniture', 'Демо Поставка муки', 'supplier', 'demo_payee_flour'),
    ('cp_logistics', 'co_furniture', 'Демо Логистика', 'supplier', 'demo_payee_logistics'),
    ('cp_equipment', 'co_furniture', 'Демо Оборудование', 'supplier', 'demo_payee_equipment'),
    ('cp_tax', 'co_furniture', 'Условный налоговый получатель', 'government', 'demo_payee_tax'),
    ('cp_print_customer', 'co_print', 'Демо Издательство', 'customer', NULL),
    ('cp_print_paper', 'co_print', 'Демо Бумага', 'supplier', 'demo_payee_paper');

-- Entries here are in whole BYN for readability. All stored amounts are kopecks.
WITH entries(id, counterparty_id, booking_date, amount_rub, category, description, document_ref) AS (VALUES
    ('txn_f01', 'cp_retail', '2026-09-03', 225000, 'sales', 'Оплата партии мебели', 'SALE-0903'),
    ('txn_f02', 'cp_landlord', '2026-09-05', -95000, 'rent', 'Аренда за сентябрь', 'RENT-09'),
    ('txn_f03', 'cp_wood', '2026-09-09', -68000, 'supplies', 'Поставка материалов', 'WOOD-0909'),
    ('txn_f04', 'cp_payroll', '2026-09-15', -240000, 'payroll', 'Зарплата за сентябрь', 'PAY-09'),
    ('txn_f05', 'cp_logistics', '2026-09-16', -27000, 'logistics', 'Доставка на склад', 'LOG-0916'),
    ('txn_f06', 'cp_studio', '2026-09-21', 310000, 'sales', 'Оплата заказа студии', 'SALE-0921'),
    ('txn_f07', NULL, '2026-09-30', -1800, 'fee', 'Расчётно-кассовое обслуживание', NULL),
    ('txn_f08', 'cp_retail', '2026-10-02', 280000, 'sales', 'Оплата партии мебели', 'SALE-1002'),
    ('txn_f09', 'cp_landlord', '2026-10-05', -95000, 'rent', 'Аренда за октябрь', 'RENT-10'),
    ('txn_f10', 'cp_wood', '2026-10-08', -82000, 'supplies', 'Поставка материалов', 'WOOD-1008'),
    ('txn_f11', 'cp_payroll', '2026-10-15', -245000, 'payroll', 'Зарплата за октябрь', 'PAY-10'),
    ('txn_f12', 'cp_logistics', '2026-10-16', -29500, 'logistics', 'Доставка на склад', 'LOG-1016'),
    ('txn_f13', 'cp_studio', '2026-10-23', 290000, 'sales', 'Оплата заказа студии', 'SALE-1023'),
    ('txn_f14', NULL, '2026-10-30', -1800, 'fee', 'Расчётно-кассовое обслуживание', NULL),
    ('txn_f15', 'cp_retail', '2026-11-02', 255000, 'sales', 'Оплата партии мебели', 'SALE-1102'),
    ('txn_f16', 'cp_wood', '2026-11-04', -100000, 'supplies', 'Поставка фурнитуры', 'WOOD-1104'),
    ('txn_f17', 'cp_tax', '2026-11-06', -50000, 'tax', 'Налоговый платёж', 'TAX-1106'),
    ('txn_f18', 'cp_wood', '2026-11-11', -100000, 'supplies', 'Поставка материалов', 'WOOD-1111'),
    ('txn_f19', 'cp_logistics', '2026-11-13', -37465, 'logistics', 'Доставка на склад', 'LOG-1113'),
    ('txn_f20', 'cp_wood', '2026-11-16', -92000, 'supplies', 'Поставка материалов', 'WOOD-1116'),
    ('txn_f21', 'cp_retail', '2026-11-17', 188000, 'sales', 'Оплата партии мебели', 'SALE-1117'),
    ('txn_f22', 'cp_studio', '2026-11-18', 217500, 'sales', 'Оплата заказа студии', 'SALE-1118'),
    ('txn_f23', NULL, '2026-11-19', -1930, 'fee', 'Пакет банковских услуг', NULL)
)
INSERT INTO bank_transactions
    (id, company_id, account_id, counterparty_id, bank_reference, occurred_at, booked_at, booking_date,
     amount_minor, status, category, description, document_ref)
SELECT id, 'co_furniture', 'acc_main', counterparty_id, 'demo_bank_' || id,
       booking_date || 'T09:00:00Z', booking_date || 'T09:10:00Z', booking_date,
       amount_rub * 100, 'booked', category, description, document_ref
FROM entries;

INSERT INTO bank_transactions
    (id, company_id, account_id, counterparty_id, bank_reference, occurred_at, booked_at, booking_date,
     amount_minor, status, category, description, document_ref)
VALUES
    ('txn_reserve_interest', 'co_furniture', 'acc_reserve', NULL, 'demo_bank_reserve_interest', '2026-10-30T09:00:00Z', '2026-10-30T09:05:00Z', '2026-10-30', 150000, 'booked', 'interest', 'Проценты на остаток', NULL),
    ('txn_reserve_hold', 'co_furniture', 'acc_reserve', NULL, 'demo_bank_reserve_hold', '2026-11-20T08:00:00Z', NULL, NULL, -200000, 'pending', 'fee', 'Резерв под комиссию', NULL),
    ('txn_reserve_cancelled', 'co_furniture', 'acc_reserve', NULL, 'demo_bank_reserve_cancelled', '2026-11-18T08:00:00Z', NULL, NULL, -99900, 'cancelled', 'fee', 'Отменённое списание', NULL),
    ('txn_print_income', 'co_print', 'acc_print', 'cp_print_customer', 'demo_bank_print_income', '2026-11-12T09:00:00Z', '2026-11-12T09:11:00Z', '2026-11-12', 1350000, 'booked', 'sales', 'Предоплата тиража', 'PRINT-121'),
    ('txn_print_partial', 'co_print', 'acc_print', 'cp_print_paper', 'demo_bank_print_partial', '2026-11-17T10:00:00Z', '2026-11-17T10:02:00Z', '2026-11-17', -1250000, 'booked', 'supplies', 'Частичная оплата бумаги', 'PAPER-053'),
    ('txn_print_pending_in', 'co_print', 'acc_print', 'cp_print_customer', 'demo_bank_print_pending_in', '2026-11-20T08:10:00Z', NULL, NULL, 600000, 'pending', 'sales', 'Ожидает зачисления', 'PRINT-122');

INSERT INTO obligations
    (id, company_id, account_id, counterparty_id, document_ref, category, amount_minor, settled_minor,
     created_date, due_date, status)
VALUES
    ('obl_rent', 'co_furniture', 'acc_main', 'cp_landlord', 'RENT-11', 'rent', 10000000, 0, '2026-11-12', '2026-11-23', 'open'),
    ('obl_supply', 'co_furniture', 'acc_main', 'cp_wood', 'WOOD-1124', 'supplies', 20000000, 0, '2026-11-17', '2026-11-24', 'open'),
    ('obl_payroll', 'co_furniture', 'acc_main', 'cp_payroll', 'PAY-11', 'payroll', 25000000, 0, '2026-11-18', '2026-11-24', 'open'),
    ('obl_flour', 'co_furniture', 'acc_reserve', 'cp_flour', 'FLOUR-1124', 'supplies', 420000, 0, '2026-11-19', '2026-11-24', 'open'),
    ('obl_wood_paid', 'co_furniture', 'acc_main', 'cp_wood', 'WOOD-1111', 'supplies', 10000000, 10000000, '2026-11-09', '2026-11-13', 'paid'),
    ('obl_print_partial', 'co_print', 'acc_print', 'cp_print_paper', 'PAPER-053', 'supplies', 3000000, 1250000, '2026-11-13', '2026-11-19', 'partially_paid'),
    ('obl_print_next', 'co_print', 'acc_print', 'cp_print_paper', 'PAPER-054', 'supplies', 3000000, 0, '2026-11-17', '2026-11-23', 'open'),
    ('obl_print_cancelled', 'co_print', 'acc_print', 'cp_print_paper', 'PAPER-052', 'supplies', 900000, 0, '2026-11-09', '2026-11-18', 'cancelled');

INSERT INTO receivables
    (id, company_id, account_id, counterparty_id, document_ref, amount_minor, expected_date, status, booked_transaction_id)
VALUES
    ('rec_client', 'co_furniture', 'acc_main', 'cp_retail', 'SALE-1125', 30000000, '2026-11-25', 'expected', NULL),
    ('rec_studio_paid', 'co_furniture', 'acc_main', 'cp_studio', 'SALE-1118', 21750000, '2026-11-18', 'received', 'txn_f22'),
    ('rec_print_overdue', 'co_print', 'acc_print', 'cp_print_customer', 'PRINT-123', 1000000, '2026-11-18', 'overdue', NULL),
    ('rec_print_pending', 'co_print', 'acc_print', 'cp_print_customer', 'PRINT-122', 600000, '2026-11-20', 'expected', NULL);

INSERT INTO payment_orders
    (id, company_id, account_id, counterparty_id, obligation_id, document_ref, amount_minor, created_at,
     scheduled_date, status, idempotency_key, booked_transaction_id, failure_code)
VALUES
    ('ord_wood_paid', 'co_furniture', 'acc_main', 'cp_wood', 'obl_wood_paid', 'WOOD-1111', 10000000, '2026-11-11T08:00:00Z', NULL, 'booked', 'demo_idem_wood_paid', 'txn_f18', NULL),
    ('ord_wood_duplicate', 'co_furniture', 'acc_main', 'cp_wood', 'obl_wood_paid', 'WOOD-1111', 10000000, '2026-11-20T08:55:00Z', NULL, 'draft', 'demo_idem_wood_duplicate', NULL, NULL),
    ('ord_print_partial', 'co_print', 'acc_print', 'cp_print_paper', 'obl_print_partial', 'PAPER-053', 1250000, '2026-11-17T09:30:00Z', NULL, 'booked', 'demo_idem_print_partial', 'txn_print_partial', NULL),
    ('ord_print_failed', 'co_print', 'acc_print', 'cp_print_paper', 'obl_print_next', 'PAPER-054', 3000000, '2026-11-20T08:00:00Z', NULL, 'failed', 'demo_idem_print_failed', NULL, 'BANK_TEMPORARILY_UNAVAILABLE');

COMMIT;
