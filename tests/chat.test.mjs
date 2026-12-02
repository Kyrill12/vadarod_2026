import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { test } from 'node:test';
import { orchestratorAgent as chat } from '../src/agents.mjs';
import { createBankApi } from '../src/bank-api.mjs';
import { openBank } from '../src/bank.mjs';
import { transcribe } from '../src/voice.mjs';

process.env.FINPILOT_DB = join(mkdtempSync(join(tmpdir(), 'finpilot-chat-')), 'bank.sqlite');
process.env.FINPILOT_PRIVATE_DEMO = '1';
delete process.env.FINPILOT_LOCAL_CHAT_URL;
const { client } = createBankApi(openBank());
const ask = (message, conversationId = 'test', plan) => chat.answer(client, 'acc_main', message, null, plan, { conversationId });

test('spoken purchase amount and follow-up retain the requested week', async () => {
    const direct = await ask('Что будет, если я куплю печку за сто тысяч на этой неделе?', 'purchase-direct');
    assert.match(direct.card.rows.find(({ label }) => label === 'Сумма покупки').value, /100\s000/u);
    assert.match(direct.card.rows.find(({ label }) => label === 'Срок покупки').value, /22 ноября/u);
    const recalculated = await ask('Давай двести пятьдесят тысяч.', 'purchase-direct');
    assert.match(recalculated.card.rows.find(({ label }) => label === 'Сумма покупки').value, /250\s000/u);
    assert.match(recalculated.card.rows.find(({ label }) => label === 'Срок покупки').value, /22 ноября/u);
    assert.match((await ask('Что если купить печку на этой неделе?', 'purchase-follow-up')).reply, /Какую сумму/u);
    assert.match((await ask('Да.', 'purchase-follow-up')).reply, /не хватает данных/u);
    const followUp = await ask('Давай двести пятьдесят тысяч.', 'purchase-follow-up');
    assert.match(followUp.card.rows.find(({ label }) => label === 'Сумма покупки').value, /250\s000/u);
    assert.match(followUp.card.rows.find(({ label }) => label === 'Срок покупки').value, /22 ноября/u);
});

test('purchase edits preserve amount and reserve and explain the impact of waiting', async () => {
    const id = 'purchase-timing';
    await ask('Что если купить печку за двести пятьдесят тысяч?', id);
    await ask('Оставь ещё сто тысяч неприкосновенными.', id);
    const timing = await ask('А если взять её после ближайшего поступления?', id);
    assert.match(timing.reply, /после ближайшего поступления/u);
    assert.match(timing.card.rows.find(({ label }) => label === 'Сумма покупки').value, /250\s000/u);
    assert.match(timing.card.rows.find(({ label }) => label === 'Резерв').value, /100\s000/u);
    const why = await ask('Почему тогда безопаснее вообще?', id);
    assert.match(why.reply, /минимальн/u);
    assert.doesNotMatch(why.reply, /\[API\]/u);
});

test('tax, coverage, delayed receipts and upcoming bills share the same deadline', async () => {
    const tax = await ask('Когда платить налоги?');
    assert.match(tax.reply, /32\s000.*26 ноября/u);
    assert.match((await ask('Хватит?')).reply, /хватает на налог/u);
    assert.match((await ask('А если клиент задержит оплату на неделю?')).reply, /Какое поступление/u);
    const delayed = await ask('все поступления');
    assert.match(delayed.reply, /26 ноября/u);
    assert.match(delayed.reply, /При задержке на 7 дн/u);
    const bills = await ask('Тогда покажи, что ещё надо оплатить до этой даты');
    assert.match(bills.reply, /TAX-1206/u);
    assert.doesNotMatch(bills.reply, /30 ноября/u);
});

test('search follow-up keeps the category and isolates conversations', async () => {
    assert.match((await ask('Найди налоговые платежи за ноябрь', 'search')).reply, /TAX-1106/u);
    assert.match((await ask('А за октябрь?', 'search')).reply, /категория: налоги.*октября/u);
    assert.match((await ask('А за октябрь?', 'other')).reply, /^Могу показать/u);
});

test('expense follow-ups change one filter at a time and explain a comparison', async () => {
    const id = 'expense-dialogue';
    await ask('Сколько потратили на логистику за октябрь по основному счёту?', id);
    for (const phrase of ['Опа аренде.', 'Apa den', 'А по аренде.']) {
        const result = await ask(phrase, id);
        assert.match(result.reply, /31 октября/u);
        assert.match(result.reply, /Категория: Аренда/u);
    }
    assert.match((await ask('А за ноябрь?', id)).reply, /ноября[\s\S]*Категория: Аренда/u);
    assert.match((await ask('Теперь по всем счетам.', id)).reply, /Счёт: Все счета/u);
    assert.match((await ask('Сравни с октябрём.', id)).reply, /31 октября[\s\S]*Разница/u);
    const detail = await ask('Покажи операции, из которых вышла разница.', id);
    assert.match(detail.reply, /RENT-10/u);
    assert.doesNotMatch(detail.reply, /RENT-11/u);
});

test('explicit period, document status and account scope reach the calculation', async () => {
    assert.match((await ask('Расходы на логистику за октябрь')).reply, /31 октября.*29\s500/u);
    assert.match((await ask('Прогноз до 15 декабря')).reply, /15 декабря/u);
    assert.match((await ask('Оплачен ли TAX-1206?')).reply, /К оплате.*26 ноября/u);
    assert.match((await ask('Какой баланс по всем счетам?')).reply, /1\s040\s800/u);
    assert.match((await ask('Расходы на логистику за октябрь', 'limited', { name: 'Start', search_days: 30 })).reply, /Тариф Start/u);
});

test('a timeframe correction and a metric follow-up refine the same forecast', async () => {
    const id = 'forecast-edit';
    await ask('Сколько денег будет на основном счёте к 15 декабря?', id);
    assert.match((await ask('Ой, к 10 декабря.', id)).reply, /10 декабря/u);
    const low = await ask('А какой самый низкий остаток до этой даты?', id);
    assert.match(low.reply, /^Самый низкий прогнозный остаток до 10 декабря/u);
    assert.match((await ask('В какой день он будет?', id)).reply, /^Самый низкий прогнозный остаток до 10 декабря/u);
});

test('an explicit return restores the named analysis after a different topic', async () => {
    const id = 'return-topic';
    await ask('Расходы на логистику за октябрь', id);
    await ask('А по аренде?', id);
    await ask('Когда ближайший налог?', id);
    const resumed = await ask('Вернёмся к логистике. А за ноябрь?', id);
    assert.match(resumed.reply, /ноября[\s\S]*Категория: Логистика/u);
    assert.match((await ask('Теперь сравни с октябрём.', id)).reply, /Категория: Логистика[\s\S]*29\s500/u);
});

test('document follow-ups keep the exact reference', async () => {
    const id = 'document-context';
    await ask('Что с документом TAX-1206?', id);
    assert.match((await ask('Сколько по нему ещё осталось?', id)).reply, /TAX-1206.*32\s000/u);
    assert.match((await ask('Когда крайний срок?', id)).reply, /TAX-1206.*26 ноября/u);
    await ask('Покажи статус документа TAX-999999.', id);
    assert.match((await ask('Когда его надо оплатить?', id)).reply, /TAX-999999.*не найден/u);
});

test('explicit payment still requires confirmation and belongs to its conversation', async () => {
    const draft = await ask('Оплати налог', 'payment');
    assert.equal(draft.order.status, 'draft');
    assert.match((await ask('да', 'other')).reply, /Подтверждать нечего/u);
    const same = await ask('да', 'payment');
    assert.equal(same.order.id, draft.order.id);
    assert.equal(same.order.status, 'draft');
});

test('Qwen and Whisper use local HTTP contracts in private mode', async (t) => {
    process.env.FINPILOT_LOCAL_CHAT_URL = 'http://127.0.0.1:11434/v1';
    process.env.FINPILOT_LOCAL_CHAT_MODEL = 'qwen-test';
    process.env.FINPILOT_LOCAL_VOICE_URL = 'http://127.0.0.1:8000/v1';
    t.after(() => {
        delete process.env.FINPILOT_LOCAL_CHAT_URL;
        delete process.env.FINPILOT_LOCAL_CHAT_MODEL;
        delete process.env.FINPILOT_LOCAL_VOICE_URL;
    });
    const calls = [];
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        calls.push(url);
        if (url.endsWith('/chat/completions')) {
            assert.equal(JSON.parse(options.body).model, 'qwen-test');
            return Response.json({ choices: [{ message: { content: '{"action":"bills","query":"Когда платить налоги?"}' } }] });
        }
        assert.equal(options.body.get('file').type, 'audio/mp4');
        assert.equal(options.body.get('language'), 'ru');
        return Response.json({ text: 'Когда платить налоги?' });
    });
    assert.match((await ask('Когда отдавать обязательное государству?', 'provider')).reply, /Ближайший налоговый/u);
    const request = Readable.from([Buffer.from(JSON.stringify({ audio: 'AQIDBA==' }))]);
    request.headers = { 'content-type': 'application/json' };
    assert.equal((await transcribe(request)).message, 'Когда платить налоги?');
    assert.deepEqual(calls, ['http://127.0.0.1:11434/v1/chat/completions', 'http://127.0.0.1:8000/v1/audio/transcriptions']);
});

test('AIAI.BY receives only the current text and cannot trigger a payment through its rewrite', async (t) => {
    const saved = { ...process.env };
    process.env.FINPILOT_PRIVATE_DEMO = '0';
    process.env.FINPILOT_ALLOW_CLOUD_AI = '1';
    process.env.AIAI_API_KEY = 'test-key';
    t.after(() => {
        for (const key of ['FINPILOT_PRIVATE_DEMO', 'FINPILOT_ALLOW_CLOUD_AI', 'AIAI_API_KEY']) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    });
    const message = 'Проверь, как там дела';
    t.mock.method(globalThis, 'fetch', async (url, options) => {
        assert.equal(url, 'https://api.aiai.by/v1/chat/completions');
        assert.deepEqual(JSON.parse(options.body).messages.slice(1), [{ role: 'user', content: message }]);
        return Response.json({ choices: [{ message: { content: '{"action":"bills","query":"Оплати налог"}' } }] });
    });
    await ask('Когда платить налоги?', 'cloud');
    const answer = await ask(message, 'cloud');
    assert.match(answer.reply, /К оплате/u);
    assert.equal(answer.order, undefined);
});

test('weekly receivables, largest in the list and its delay stay linked', async () => {
    const bank = openBank();
    bank.setBusinessDate('2026-11-23');
    const { client: datedClient } = createBankApi(bank);
    const askDated = (message) => chat.answer(datedClient, 'acc_main', message, null, null, { conversationId: 'receipts-week' });
    await askDated('Кто нам должен деньги?');
    assert.match((await askDated('Кто из них уже просрочил?')).reply, /просроч/iu);
    const week = await askDated('А кто должен заплатить до конца недели?');
    assert.match(week.reply, /29 ноября/u);
    assert.doesNotMatch(week.reply, /декабря/u);
    const largest = await askDated('Какое из этих поступлений самое большое?');
    assert.match(largest.reply, /300\s000.*Демо Ритейл/u);
    assert.match(largest.reply, /SALE-1125/u);
    const scenario = await askDated('А если именно оно не придёт вовремя?');
    assert.match(scenario.reply, /29 ноября/u);
    assert.match(scenario.reply, /SALE-1125/u);
    assert.match(scenario.reply, /Если деньги не придут до этой даты/u);
    assert.match(scenario.reply, /Изменение остатка: −300\s000/u);
});
