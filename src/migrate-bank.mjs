// The working copy of the bank database is upgraded in place; banking-fixtures keeps the original schema.
export function migrateBank(db) {
    const version = () => db.prepare('PRAGMA user_version').get().user_version;
    if (version() !== 1 && version() !== 2) return;

    db.exec('PRAGMA foreign_keys = OFF; BEGIN IMMEDIATE;');
    try {
        if (version() === 1) {
            const { sql: balanceView } = db.prepare(
                "SELECT sql FROM sqlite_schema WHERE type = 'view' AND name = 'account_balances'",
            ).get();
            db.exec(`
                CREATE TABLE accounts_byn (
                    id TEXT PRIMARY KEY,
                    company_id TEXT NOT NULL REFERENCES companies(id),
                    name TEXT NOT NULL,
                    currency TEXT NOT NULL CHECK (currency = 'BYN'),
                    opening_date TEXT NOT NULL,
                    opening_balance_minor INTEGER NOT NULL CHECK (opening_balance_minor >= 0),
                    UNIQUE (company_id, id)
                ) STRICT;
                INSERT INTO accounts_byn (id, company_id, name, currency, opening_date, opening_balance_minor)
                    SELECT id, company_id, name, 'BYN', opening_date, opening_balance_minor FROM accounts;
                DROP VIEW account_balances;
                DROP TABLE accounts;
                ALTER TABLE accounts_byn RENAME TO accounts;
                ${balanceView};
                PRAGMA user_version = 2;
            `);
        }
        if (version() === 2) {
            // Version 3: account numbers, the user's own accounts as payees ('own') and transfers between them ('transfer').
            const views = db.prepare("SELECT name, sql FROM sqlite_schema WHERE type = 'view'").all();
            const indexes = db.prepare(`SELECT sql FROM sqlite_schema WHERE type = 'index' AND sql IS NOT NULL
                AND tbl_name IN ('counterparties', 'bank_transactions')`).all();
            for (const { name } of views) db.exec(`DROP VIEW ${name}`);
            rebuild(db, 'counterparties', "'government')", "'government', 'own')");
            rebuild(db, 'bank_transactions', "'interest')", "'interest', 'transfer')");
            for (const { sql } of [...indexes, ...views]) db.exec(sql);
            db.exec(`
                ALTER TABLE accounts ADD COLUMN number TEXT;
                ALTER TABLE counterparties ADD COLUMN account_number TEXT;
                CREATE UNIQUE INDEX accounts_by_number ON accounts(number);
                CREATE UNIQUE INDEX counterparties_by_number ON counterparties(company_id, account_number);
                PRAGMA user_version = 3;
            `);
        }
        if (db.prepare('PRAGMA foreign_key_check').get()) throw new Error('Bank database migration broke foreign keys.');
        db.exec('COMMIT;');
    } catch (error) {
        db.exec('ROLLBACK;');
        throw error;
    } finally {
        db.exec('PRAGMA foreign_keys = ON;');
    }
}

// SQLite cannot change a CHECK constraint, so the table is copied under the widened one.
function rebuild(db, table, from, to) {
    const { sql } = db.prepare("SELECT sql FROM sqlite_schema WHERE type = 'table' AND name = ?").get(table);
    if (!sql.includes(from)) throw new Error(`Unexpected ${table} schema.`);
    db.exec(sql.replace(from, to).replace(/^CREATE TABLE "?\w+"?/, `CREATE TABLE ${table}_next`));
    db.exec(`INSERT INTO ${table}_next SELECT * FROM ${table}; DROP TABLE ${table}; ALTER TABLE ${table}_next RENAME TO ${table};`);
}
