// Exports the demo bank in the organisers' data layout (clients, balances, counterparties, PAYDOCBY documents)
// from a fresh copy of banking-fixtures, the same data the app starts with, and checks it before writing.
// Usage: node scripts/export-v1.mjs  →  docs/materials/v1/
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = join(root, 'docs', 'materials', 'v1');
const work = mkdtempSync(join(tmpdir(), 'finpilot-v1-'));
copyFileSync(join(root, 'banking-fixtures', 'banking.sqlite'), join(work, 'banking.sqlite'));
process.env.FINPILOT_DB = join(work, 'banking.sqlite');

const { openBank } = await import('../src/bank.mjs');
const { createBankV1 } = await import('../src/bank-v1.mjs');
const { normalizeNumber } = await import('../src/account-numbers.mjs');

const bank = openBank();
const v1 = createBankV1({ bank, file: join(work, 'bank-v1.json'), audit: { log() {} }, orderFacts: () => ({}) });
const data = v1.dataset();

// The checks the provided samples failed: valid JSON, IBAN and UNP check digits, references that agree with each other.
const problems = [];
const unpValid = (unp) => /^\d{9}$/.test(unp)
    && [29, 23, 19, 17, 13, 7, 5, 3].reduce((sum, weight, index) => sum + weight * Number(unp[index]), 0) % 11 === Number(unp[8]);
const [client] = data.clients.clients;
const ownAccounts = new Set(client.accounts);
const payees = new Map(data.counterparties.counterparties.map((entry) => [entry.account, entry]));
for (const iban of client.accounts) if (normalizeNumber(iban) !== iban) problems.push(`IBAN клиента ${iban}`);
if (!unpValid(client.unp)) problems.push(`УНП клиента ${client.unp}`);
for (const entry of data.balances) if (!ownAccounts.has(entry.accountNumber)) problems.push(`баланс чужого счёта ${entry.accountNumber}`);
const ids = new Set();
for (const entry of data.counterparties.counterparties) {
    if (ids.has(entry.counterparty_id)) problems.push(`повтор ${entry.counterparty_id}`);
    ids.add(entry.counterparty_id);
    if (normalizeNumber(entry.account) !== entry.account) problems.push(`IBAN ${entry.counterparty_id}`);
    if (!unpValid(entry.unp)) problems.push(`УНП ${entry.counterparty_id}`);
}
for (const document of data.documents.documents) {
    const value = (name) => document.attributes.find((entry) => entry.enumName === name)?.value;
    const account = value('COMMON_COLUMNS_CONTRAGENT_ACCOUNT');
    const name = value('COMMON_COLUMNS_CONTRAGENT');
    if (!ownAccounts.has(value('COMMON_COLUMNS_CUSTOMER_ACCOUNT'))) problems.push(`документ ${document.id}: счёт плательщика`);
    if (!ownAccounts.has(account) && payees.get(account)?.name !== name) problems.push(`документ ${document.id}: счёт получателя не совпадает с именем`);
    if (!ownAccounts.has(account) && payees.get(account)?.unp !== value('COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER')) problems.push(`документ ${document.id}: УНП получателя`);
}
JSON.parse(JSON.stringify(data));
if (problems.length) {
    console.error(`Набор не прошёл проверку:\n${problems.join('\n')}`);
    process.exit(1);
}

mkdirSync(out, { recursive: true });
const write = (name, value) => writeFileSync(join(out, name), `${JSON.stringify(value, null, 2)}\n`);
write('clients.json', data.clients);
write('balances.json', data.balances);
write('counterparties.json', data.counterparties);
write(`documents-${client.id}.json`, data.documents);
const statuses = data.documents.documents.reduce((count, document) => ({ ...count, [document.status.name]: (count[document.status.name] ?? 0) + 1 }), {});
console.log(`docs/materials/v1: клиент ${client.id}, счетов ${client.accounts.length}, контрагентов ${data.counterparties.counterparties.length}, `
    + `документов ${data.documents.documents.length} (${Object.entries(statuses).map(([name, count]) => `${name} ${count}`).join(', ')}). Проверки пройдены.`);
// The bank keeps its own connection open until the process ends; Windows then refuses to delete the file, which is harmless.
try { rmSync(work, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
