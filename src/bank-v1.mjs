import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { BankError } from './bank.mjs';
import { normalizeNumber } from './account-numbers.mjs';
import { faults } from './faults.mjs';

// The bank API in the organisers' format (/api/v1: clients, balances, counterparties, PAYDOCBY documents),
// served from the same demo bank as /bank/v1. All data stays synthetic: the bank codes FINP and DEMO,
// the BICs, UNPs, names and addresses are made up, and an IBAN or UNP always passes its check digits.

export const clientId = 2000000101;
const creatorId = 30700101;
const creatorPostId = 1100000101;
const banks = {
    FINP: { bic: 'FINPBY2X', name: "ЗАО 'ФИНПИЛОТ ДЕМО-БАНК' Г.МИНСК" },
    DEMO: { bic: 'DEMOBY2X', name: "ОАО 'ДЕМО-БАНК' Г.МИНСК" },
};
const statuses = {
    draft: { id: 17010, name: 'Черновик', businessDescription: null, iconName: 'InProgress', statusColor: '#8A94A6' },
    accepted: { id: 17020, name: 'Принят банком', businessDescription: null, iconName: 'InProgress', statusColor: '#2B7DE9' },
    executed: { id: 17041, name: 'Исполнен', businessDescription: null, iconName: 'Success', statusColor: '#21A19A' },
    rejected: { id: 17060, name: 'Отклонен', businessDescription: null, iconName: 'Error', statusColor: '#E5484D' },
};
// What a client fills in; the bank adds the dates and the reference.
const editable = ['PAYMENT_TYPE', 'PAYMENT_URGENCY', 'CHARGES_TYPE', 'COMMON_COLUMNS_DOC_DATE', 'COMMON_COLUMNS_DOC_NUMBER',
    'COMMON_COLUMNS_CUSTOMER_ACCOUNT', 'COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE', 'COMMON_COLUMNS_AMOUNT', 'PAYMENT_PURPOSE',
    'COMMON_COLUMNS_CONTRAGENT', 'COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER', 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT',
    'CONTRAGENT_BANK_NAME', 'COMMON_COLUMNS_CONTRAGENT_BANK_BIC', 'COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE'];
const required = ['COMMON_COLUMNS_CUSTOMER_ACCOUNT', 'COMMON_COLUMNS_AMOUNT', 'PAYMENT_PURPOSE', 'COMMON_COLUMNS_CONTRAGENT', 'COMMON_COLUMNS_CONTRAGENT_ACCOUNT'];
const reasons = { 400: 'Bad Request', 401: 'Unauthorized', 403: 'Forbidden', 404: 'Not Found', 409: 'Conflict',
    422: 'Unprocessable Entity', 500: 'Internal Server Error', 502: 'Bad Gateway' };

// A Belarusian UNP: eight digits and a check digit (weights 29 23 19 17 13 7 5 3, modulo 11; 10 is not allowed).
export function makeUnp(seed, first = '1') {
    let digits = first + BigInt(`0x${createHash('sha256').update(seed).digest('hex')}`).toString().slice(0, 7);
    for (;;) {
        const check = [29, 23, 19, 17, 13, 7, 5, 3].reduce((sum, weight, index) => sum + weight * Number(digits[index]), 0) % 11;
        if (check < 10) return `${digits}${check}`;
        digits = String(Number(digits) + 1).padStart(8, '0');
    }
}

const amountText = (minor) => (minor / 100).toFixed(2);
const isoDay = (text) => text.split('.').reverse().join('-');

export function createBankV1({ bank, file, confirmations, executeOrder, audit, orderFacts, checkActive = () => {} }) {
    const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
    state.ids ??= {};
    state.counterparties ??= {};
    state.drafts ??= {};
    state.keys ??= {};
    state.next ??= 20095301;
    const save = () => {
        mkdirSync(dirname(file), { recursive: true });
        writeFileSync(file, JSON.stringify(state, null, 2));
    };
    const company = bank.company;
    const unp = makeUnp(company.id, '1');
    const stamp = (iso) => {
        const parts = Object.fromEntries(new Intl.DateTimeFormat('ru-RU', { timeZone: company.time_zone || 'UTC', day: '2-digit', month: '2-digit',
            year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((part) => [part.type, part.value]));
        return { date: `${parts.day}.${parts.month}.${parts.year}`, time: `${parts.day}.${parts.month}.${parts.year} ${parts.hour}:${parts.minute}:${parts.second}` };
    };
    const day = (iso) => iso.slice(0, 10).split('-').reverse().join('.');
    // Ids are given once and kept in the state file, so a document keeps its number across restarts.
    function idFor(key) {
        if (!state.ids[key]) {
            state.ids[key] = state.next++;
            save();
        }
        return state.ids[key];
    }
    function counterpartyId(id) {
        if (!state.counterparties[id]) {
            state.counterparties[id] = `CP-${String(Object.keys(state.counterparties).length + 1).padStart(3, '0')}`;
            save();
        }
        return state.counterparties[id];
    }
    const bankOf = (iban) => banks[iban?.slice(4, 8)] ?? banks.DEMO;

    function accounts() {
        return bank.snapshot('acc_main').accounts;
    }

    function client() {
        return {
            id: clientId,
            name: `Общество с ограниченной ответственностью «${company.name}»`,
            branch: { id: 1, bic: banks.FINP.bic, nameBic: banks.FINP.name },
            unp,
            type: { id: 1, nameShort: 'ЮЛ', description: 'Юридическое лицо' },
            lawAddress: { address: 'Примерная ул. 1, пом. 17\n', country: 'БЕЛАРУСЬ', region: 'Минская', zip: '220000' },
            contacts: { chiefName: 'Демидов Илья Петрович', chiefPhone: '375290000017' },
            accounts: accounts().map((account) => account.number),
        };
    }

    function balance(account) {
        return { accountNumber: account.number, clientId, currency: { code: '933', alphaCode: 'BYN' }, balance: amountText(account.available_balance_minor) };
    }

    function counterparties() {
        return bank.counterparties().map((entry) => ({
            counterparty_id: counterpartyId(entry.id), name: entry.name, unp: makeUnp(`cp:${entry.id}`, '2'),
            account: entry.account_number, bank: bankOf(entry.account_number).name, bic: bankOf(entry.account_number).bic,
        }));
    }

    // Every outgoing payment as a PAYDOCBY document: payment orders of all accounts, statement payments made before them
    // (no order behind them) and drafts started through this API.
    function sources() {
        const list = [];
        const own = new Map(accounts().map((account) => [account.id, account]));
        const payees = new Map(bank.counterparties().map((entry) => [entry.id, entry]));
        for (const account of own.values()) {
            const data = bank.snapshot(account.id);
            const ordered = new Set(data.orders.map((order) => order.booked_transaction_id).filter(Boolean));
            const booked = new Map(data.transactions.map((entry) => [entry.id, entry]));
            for (const order of data.orders) {
                list.push({ key: `order:${order.id}`, account, order, entry: booked.get(order.booked_transaction_id) ?? null,
                    payee: payees.get(order.counterparty_id) ?? null, target: own.get(order.counterparty_id?.replace(/^cp_own_/, '')) ?? null,
                    at: order.created_at });
            }
            for (const entry of data.transactions) {
                if (entry.amount_minor >= 0 || !entry.counterparty_id || ordered.has(entry.id) || entry.status === 'cancelled'
                    || entry.counterparty_id.startsWith('cp_own_')) continue;
                list.push({ key: `tx:${entry.id}`, account, entry, payee: payees.get(entry.counterparty_id) ?? null, at: entry.occurred_at });
            }
        }
        // The oldest documents get the smallest numbers the first time they are seen.
        for (const source of [...list].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key))) source.id = idFor(source.key);
        for (const [id, draft] of Object.entries(state.drafts)) {
            if (!draft.order_id) list.push({ key: `v1:${id}`, id: Number(id), draft, at: draft.created_at });
        }
        return list;
    }

    function documentOf(source) {
        const { order, entry, account, payee, target } = source;
        const draft = state.drafts[source.id];
        let status;
        const attributes = {
            PAYMENT_TYPE: '1', PAYMENT_URGENCY: '21', CHARGES_TYPE: '1', COMMON_COLUMNS_CUSTOMER_UNP: unp,
            COMMON_COLUMNS_CUSTOMER_CURRENCY_CODE: '933', COMMON_COLUMNS_CONTRAGENT_BANK_COUNTRY_CODE: '112',
        };
        if (source.draft) {
            status = statuses.draft;
            Object.assign(attributes, { COMMON_COLUMNS_DOC_DATE: day(source.draft.created_at) });
        } else {
            const counterpart = target
                ? { name: client().name, unp, number: target.number }
                : { name: payee?.name ?? entry?.counterparty_name ?? order?.counterparty_name, unp: makeUnp(`cp:${payee?.id ?? entry?.counterparty_id}`, '2'), number: payee?.account_number };
            const amount = order ? order.amount_minor : -entry.amount_minor;
            const created = stamp(order ? order.created_at : entry.occurred_at);
            Object.assign(attributes, {
                COMMON_COLUMNS_DOC_DATE: entry?.booking_date ? day(entry.booking_date) : created.date,
                COMMON_COLUMNS_DOC_NUMBER: (order ?? entry).document_ref ?? String(source.id).slice(-7),
                COMMON_COLUMNS_CUSTOMER_ACCOUNT: account.number,
                COMMON_COLUMNS_AMOUNT: amountText(amount),
                PAYMENT_PURPOSE: target ? 'Перевод собственных средств между счетами'
                    : order ? (order.document_ref ? `Оплата по счёту ${order.document_ref}` : 'Оплата по договору') : entry.description,
                COMMON_COLUMNS_CONTRAGENT: counterpart.name,
                COMMON_COLUMNS_CONTRAGENT_IDENTIFICATION_NUMBER: counterpart.unp,
                COMMON_COLUMNS_CONTRAGENT_ACCOUNT: counterpart.number,
                CONTRAGENT_BANK_NAME: bankOf(counterpart.number).name,
                COMMON_COLUMNS_CONTRAGENT_BANK_BIC: bankOf(counterpart.number).bic,
            });
            const stage = order?.status ?? (entry.status === 'pending' ? 'submitted' : 'booked');
            status = { draft: statuses.draft, scheduled: statuses.accepted, submitted: statuses.accepted, booked: statuses.executed,
                failed: { ...statuses.rejected, businessDescription: `Отклонён банком${order?.failure_code ? `: ${order.failure_code}` : ''}` },
                cancelled: { ...statuses.rejected, businessDescription: 'Отозван клиентом до отправки в банк' } }[stage] ?? statuses.accepted;
            if (stage !== 'draft' && stage !== 'cancelled') attributes.COMMON_COLUMNS_DATE_RECEIVED = stamp(entry?.occurred_at ?? order.created_at).time;
            if (stage === 'booked') {
                attributes.COMMON_COLUMNS_DATE_EXECUTION = stamp(entry?.booked_at ?? entry?.occurred_at ?? order.created_at).time;
                attributes.COMMON_COLUMNS_DOC_REFERENCE = `IFT${String(source.id).padStart(13, '0')}`;
            }
        }
        // What the client typed through PATCH wins over what the bank derived.
        for (const [name, value] of Object.entries(draft?.attributes ?? {})) {
            if (value === null || value === '') delete attributes[name];
            else attributes[name] = value;
        }
        return {
            id: source.id,
            attributes: Object.entries(attributes).filter(([, value]) => value != null).map(([enumName, value]) => ({ enumName, value: String(value) })),
            docType: 'PAYDOCBY',
            status,
            customerCreatorId: draft?.customerCreatorId ?? creatorId,
            postClientCreatorId: creatorPostId,
            serviceType: draft?.serviceType ?? (order ? 'MOBILE_CLIENT' : 'INTERNET_CLIENT'),
            isFavorite: draft?.isFavorite ?? false,
        };
    }

    function documents() {
        return sources().map((source) => ({ source, document: documentOf(source) }));
    }
    const attribute = (document, name) => document.attributes.find((entry) => entry.enumName === name)?.value ?? null;

    // A draft started here becomes a payment order of the demo bank once it has an account, payee, amount and purpose:
    // from then on the app and the Telegram bot show it for confirmation like any other draft.
    function materialize(id) {
        const draft = state.drafts[id];
        const values = draft.attributes;
        if (required.some((name) => !values[name])) return;
        const account = accounts().find((entry) => entry.number === normalizeNumber(values.COMMON_COLUMNS_CUSTOMER_ACCOUNT));
        if (!account) throw new BankError('COMMON_COLUMNS_CUSTOMER_ACCOUNT: счёт не принадлежит клиенту.', 400);
        if (!/^\d{1,13}(?:\.\d{1,2})?$/.test(values.COMMON_COLUMNS_AMOUNT) || Number(values.COMMON_COLUMNS_AMOUNT) <= 0) {
            throw new BankError('COMMON_COLUMNS_AMOUNT: положительная сумма с точкой и не более чем двумя знаками после неё.', 400);
        }
        const payee = bank.payee({ account_number: values.COMMON_COLUMNS_CONTRAGENT_ACCOUNT, name: values.COMMON_COLUMNS_CONTRAGENT });
        const amount = Math.round(Number(values.COMMON_COLUMNS_AMOUNT) * 100);
        const current = draft.order_id ? bank.snapshot(account.id).orders.find((order) => order.id === draft.order_id) : null;
        if (current?.status === 'draft' && current.account_id === account.id && current.counterparty_id === payee.id
            && current.amount_minor === amount && current.document_ref === (values.COMMON_COLUMNS_DOC_NUMBER ?? null)) return;
        if (current?.status === 'draft') bank.cancel(current.id);
        const order = bank.draftPayment({ account_id: account.id, counterparty_id: payee.id, amount_minor: amount, obligation_id: null,
            document_ref: values.COMMON_COLUMNS_DOC_NUMBER ?? null });
        draft.order_id = order.id;
        state.ids[`order:${order.id}`] = Number(id);
        save();
        audit.log({ type: 'draft_created', channel: 'api_v1', document_id: Number(id), ...orderFacts(order), warnings: order.warnings });
    }

    // ---- HTTP ----

    const now = () => new Date().toISOString();
    const fail = (status, message, path) => ({ status, body: { timestamp: now(), status, error: reasons[status], message, path } });

    // Bank errors (an unknown payee account, insufficient funds, a plan limit) come back in the specification's error format.
    async function handle(method, pathname, query, headers, body) {
        try {
            return await route(method, pathname, query, headers, body);
        } catch (error) {
            if (!(error instanceof BankError)) throw error;
            return fail(reasons[error.status] ? error.status : 400, error.message, pathname);
        }
    }

    async function route(method, pathname, query, headers, body) {
        // One bearer token for API clients: FINPILOT_API_TOKEN, else the public server's access token (it guards the same header), else 'demo'.
        const expected = createHash('sha256').update(`Bearer ${process.env.FINPILOT_API_TOKEN?.trim() || process.env.FINPILOT_ACCESS_TOKEN?.trim() || 'demo'}`).digest();
        if (!timingSafeEqual(expected, createHash('sha256').update(String(headers.authorization ?? '')).digest())) {
            return fail(401, 'Отсутствует или невалиден токен авторизации.', pathname);
        }
        if (!headers['x-request-id']) return fail(400, 'Отсутствует обязательный заголовок X-Request-ID.', pathname);
        const requestId = headers['x-request-id'];

        const balanceMatch = /^\/api\/v1\/accounts\/([^/]+)\/balance$/.exec(pathname);
        if (balanceMatch && method === 'GET') {
            const error = (status, code, message) => ({ status, body: { timestamp: now(), requestId, error: { code, message } } });
            if (faults.read) return error(502, 'CORE_UNAVAILABLE', 'АБС недоступна. Повторите запрос позже.');
            const number = decodeURIComponent(balanceMatch[1]);
            if (!normalizeNumber(number)) return error(400, 'INVALID_IBAN', `Номер счёта ${number} не соответствует формату IBAN или неверна контрольная сумма.`);
            const account = accounts().find((entry) => entry.number === number);
            if (!account) return error(404, 'ACCOUNT_NOT_FOUND', `Счет ${number} не найден`);
            return { status: 200, body: balance(account) };
        }

        const clientMatch = /^\/api\/v1\/clients\/([^/]+)(\/counterparties|\/documents(?:\/([^/]+)(\/sign)?)?)?$/.exec(pathname);
        if (!clientMatch) return fail(404, 'Метод не найден.', pathname);
        if (!/^\d+$/.test(clientMatch[1])) return fail(400, 'Идентификатор клиента должен быть числом.', pathname);
        if (Number(clientMatch[1]) !== clientId) return fail(404, `Клиент с id=${clientMatch[1]} не найден`, pathname);
        if (faults.read) return fail(500, 'Внутренняя ошибка сервиса: АБС не ответила.', pathname);
        const [, , part, documentId, sign] = clientMatch;

        if (!part && method === 'GET') return { status: 200, body: client() };

        if (part === '/counterparties' && method === 'GET') {
            const byUnp = query.get('unp');
            const byName = query.get('name')?.toLowerCase();
            return { status: 200, body: counterparties().filter((entry) => (!byUnp || entry.unp === byUnp)
                && (!byName || entry.name.toLowerCase().includes(byName))) };
        }

        if (part === '/documents' && method === 'GET') {
            const from = query.get('dateFrom');
            const to = query.get('dateTo');
            const limit = query.has('limit') ? Number(query.get('limit')) : 20;
            const offset = query.has('offset') ? Number(query.get('offset')) : 0;
            if ([from, to].some((date) => date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) || !Number.isInteger(limit) || limit < 1 || limit > 100
                || !Number.isInteger(offset) || offset < 0 || (query.has('statusId') && !/^\d+$/.test(query.get('statusId')))) {
                return fail(400, 'Невалидные параметры фильтрации: даты YYYY-MM-DD, limit 1–100, offset от 0.', pathname);
            }
            const list = documents().map(({ document }) => document).filter((document) => {
                const date = isoDay(attribute(document, 'COMMON_COLUMNS_DOC_DATE') ?? '');
                return (!query.has('docType') || document.docType === query.get('docType'))
                    && (!query.has('statusId') || document.status.id === Number(query.get('statusId')))
                    && (!query.has('isFavorite') || String(document.isFavorite) === query.get('isFavorite'))
                    && (!from || date >= from) && (!to || date <= to);
            }).sort((a, b) => isoDay(attribute(b, 'COMMON_COLUMNS_DOC_DATE') ?? '').localeCompare(isoDay(attribute(a, 'COMMON_COLUMNS_DOC_DATE') ?? '')) || b.id - a.id);
            return { status: 200, body: list.slice(offset, offset + limit) };
        }

        if (part === '/documents' && method === 'POST') {
            const key = headers['x-idempotency-key'];
            if (!key) return fail(400, 'Отсутствует обязательный заголовок X-Idempotency-Key.', pathname);
            if (body?.docType !== 'PAYDOCBY' || !['MOBILE_CLIENT', 'INTERNET_CLIENT'].includes(body?.serviceType) || !Number.isInteger(body?.customerCreatorId)) {
                return fail(400, 'Ожидаются docType PAYDOCBY, serviceType MOBILE_CLIENT или INTERNET_CLIENT и целый customerCreatorId.', pathname);
            }
            checkActive();
            const fingerprint = JSON.stringify([body.docType, body.serviceType, body.customerCreatorId]);
            const known = state.keys[key];
            if (known && known.fingerprint !== fingerprint) return fail(409, 'Повторный запрос с тем же X-Idempotency-Key, но другими параметрами.', pathname);
            let id = known?.id;
            if (!id) {
                id = state.next++;
                state.drafts[id] = { created_at: now(), serviceType: body.serviceType, customerCreatorId: body.customerCreatorId, isFavorite: false, attributes: {} };
                state.keys[key] = { fingerprint, id };
                save();
                audit.log({ type: 'document_created', channel: 'api_v1', document_id: id });
            }
            return { status: 201, headers: { Location: `/api/v1/clients/${clientId}/documents/${id}` }, body: { id } };
        }

        const found = documentId && documents().find(({ document }) => String(document.id) === documentId);
        if (documentId && !found) return fail(404, `Документ ${documentId} не найден.`, pathname);

        if (documentId && !sign && method === 'PATCH') {
            if (!Array.isArray(body?.attributes) || body.attributes.some((entry) => !editable.includes(entry?.enumName)
                || !(entry.value === null || typeof entry.value === 'string'))) {
                return fail(400, `attributes: массив { enumName, value }, enumName из списка: ${editable.join(', ')}.`, pathname);
            }
            if (found.document.status.id !== statuses.draft.id) return fail(409, 'Изменять можно только черновик.', pathname);
            const draft = state.drafts[found.document.id];
            if (!draft) return fail(409, 'Этот черновик создан в приложении ФинПилот: измените его там.', pathname);
            checkActive();
            for (const { enumName, value } of body.attributes) draft.attributes[enumName] = value;
            if (typeof body.isFavorite === 'boolean') draft.isFavorite = body.isFavorite;
            save();
            materialize(found.document.id);
            return { status: 200, body: documents().find(({ document }) => document.id === found.document.id).document };
        }

        if (documentId && sign && method === 'POST') {
            const key = headers['x-idempotency-key'];
            if (!key) return fail(400, 'Отсутствует обязательный заголовок X-Idempotency-Key.', pathname);
            if (!Number.isInteger(body?.signerId) || !['GOS_ECP', 'MOBILE_ECP', 'OTP_SMS'].includes(body?.signType) || typeof body?.signature !== 'string') {
                return fail(400, 'Ожидаются целый signerId, signType GOS_ECP, MOBILE_ECP или OTP_SMS и строка signature.', pathname);
            }
            // A repeated request with the same key returns the signed document instead of paying twice.
            if (state.keys[`sign:${key}`]) {
                if (state.keys[`sign:${key}`].id !== found.document.id) return fail(409, 'X-Idempotency-Key уже использован для другого документа.', pathname);
                return { status: 200, body: found.document };
            }
            const order = found.source.order;
            if (found.document.status.id !== statuses.draft.id || !order) {
                return fail(409, found.document.status.id === statuses.draft.id ? 'Черновик заполнен не полностью: нужны счёт, сумма, получатель и назначение.'
                    : `Документ в статусе «${found.document.status.name}» подписать нельзя.`, pathname);
            }
            checkActive();
            if (body.signType !== 'OTP_SMS') {
                return fail(422, 'Проверка сертификатов ГосСУОК в демо-версии недоступна. Подпишите документ одноразовым кодом: signType OTP_SMS.', pathname);
            }
            // The one-time code comes from the app or the Telegram bot ("Получить код"), the same code that confirms the payment there.
            const code = /^\d{6}$/.test(body.signature) ? body.signature : Buffer.from(body.signature, 'base64').toString('utf8').trim();
            let checked;
            try {
                checked = confirmations.check(order, { method: 'sms', code });
            } catch (error) {
                audit.log({ type: 'confirmation_rejected', channel: 'api_v1', method: 'sms', ...orderFacts(order), reason: error.message, result: 'not_sent' });
                return fail(422, `Код подтверждения не принят: ${error.message}`, pathname);
            }
            audit.log({ type: 'payment_confirmed', actor: 'user', method: 'sms', channel: 'api_v1', code_channel: checked?.channel ?? null, ...orderFacts(order) });
            executeOrder(order, checked?.channel === 'telegram' ? 'telegram_code' : 'sms');
            state.keys[`sign:${key}`] = { id: found.document.id };
            save();
            return { status: 200, body: documents().find(({ document }) => document.id === found.document.id).document };
        }

        return fail(404, 'Метод не найден.', pathname);
    }

    return {
        handle,
        // The whole dataset in the organisers' file layout, for docs/materials.
        dataset() {
            return {
                clients: { clients: [client()] },
                balances: accounts().map(balance),
                counterparties: { counterparties: counterparties() },
                documents: { documents: documents().map(({ document }) => document).sort((a, b) => a.id - b.id) },
            };
        },
    };
}
