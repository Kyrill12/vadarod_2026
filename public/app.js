import { formatMoney as money } from './money.js';
import { addDays, calendarEvents, monthDays, moveMonth } from './calendar.js';
import { initReminders } from './reminders.js';

const paths = {
    brand: '<path d="m4 17 7-10 3 4 6-6-2 13H4Z"/><path d="M8 17h6"/>',
    overview: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
    history: '<path d="M3 12a9 9 0 1 1 2.8 6.5M3 5v7h7m2-6v6l4 2"/>',
    payment: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18m-14 5h3"/>',
    calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2"/>',
    bell: '<path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9m-8 12a2 2 0 0 0 4 0"/>',
    previous: '<path d="m15 6-6 6 6 6"/>',
    next: '<path d="m9 6 6 6-6 6"/>',
    spark: '<path d="M12 2 9 9l-7 3 7 3 3 7 3-7 7-3-7-3-3-7Z"/>',
    building: '<path d="M3 21h18M5 21V7l7-4 7 4v14M9 10h1m4 0h1m-6 4h1m4 0h1m-5 7v-3h4v3"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    send: '<path d="m3 3 18 9-18 9 3-9-3-9Zm3 9h15"/>',
    credit: '<path d="M17 7 7 17m0-7v7h7"/>',
    debit: '<path d="M7 17 17 7m-7 0h7v7"/>',
    document: '<path d="M6 3h9l4 4v14H6V3Zm8 0v5h5m-9 4h5m-5 4h5"/>',
};
const icon = (key) => `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths[key] ?? ''}</svg>`;
document.querySelectorAll('[data-icon]').forEach((node) => { node.innerHTML = icon(node.dataset.icon); });

const byId = (id) => document.getElementById(id);
const content = byId('workspace-content');
const accountSelect = byId('account');
const chatForm = byId('chat-form');
const chatInput = byId('chat-input');
const conversation = byId('conversation');
const views = {
    overview: ['Обзор', 'Счета и операции компании'],
    history: ['Операции', 'Банковская выписка по выбранному счёту'],
    payments: ['Платежи', 'Счета к оплате и платёжные поручения'],
    calendar: ['Календарь', 'Сроки платежей и поступления по счёту'],
    assistant: ['Обзор', 'Счета и операции компании'],
};
const categories = { sales: 'Продажи', rent: 'Аренда', payroll: 'Зарплата', supplies: 'Поставщики', logistics: 'Логистика', equipment: 'Оборудование', tax: 'Налоги', fee: 'Комиссия', interest: 'Проценты' };
const orderStatuses = { draft: 'Черновик', scheduled: 'Запланирован', submitted: 'Отправлен', booked: 'Проведён', failed: 'Банк отклонил', cancelled: 'Отменён' };
const dates = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const dateLabel = (date) => dates.format(new Date(`${date.slice(0, 10)}T00:00:00Z`));
const months = new Intl.DateTimeFormat('ru-BY', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const weekdays = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];
const eventLabels = { due: 'К оплате', expected: 'Ожидается', booked: 'Проведено', planned: 'Запланировано' };
const escape = (text) => String(text ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
let dashboard;
let accountId = 'acc_main';
let view = 'overview';
let pending = false;
let calendarDay;
let reminderProcessed = false;

async function api(url, options) {
    const response = await fetch(url, options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error ?? 'Не удалось выполнить запрос.');
    return result;
}

const reminders = initReminders(api);

function transactionRows(entries) {
    return entries.length ? `<ul class="rows">${entries.map((entry) => {
        const incoming = entry.amount_minor > 0;
        const metadata = `${categories[entry.category] ?? entry.category} · ${dateLabel(entry.booking_date ?? entry.occurred_at)}`;
        const status = { pending: 'В обработке', cancelled: 'Отменена' }[entry.status];
        return `<li class="row"><span class="avatar${incoming ? ' credit' : ''}">${icon(incoming ? 'credit' : 'debit')}</span>
          <span class="row-copy"><strong>${escape(entry.description)}</strong><small>${escape(metadata)}</small></span>
          <span class="row-money${incoming && entry.status === 'booked' ? ' positive' : ''}">${incoming ? '+' : '−'}${money(Math.abs(entry.amount_minor))}${status ? `<small>${status}</small>` : ''}</span></li>`;
    }).join('')}</ul>` : '<p class="empty">На этом счёте пока нет операций.</p>';
}

function openBills(entries) {
    const bills = entries.filter(({ status }) => status === 'open' || status === 'partially_paid');
    if (!bills.length) return '<p class="empty">Открытых счетов к оплате нет.</p>';
    return `<ul class="rows">${bills.map((bill) => `<li class="row"><span class="avatar">${icon('document')}</span>
      <span class="row-copy"><strong>${escape(categories[bill.category] ?? bill.counterparty_name)}</strong><small>${escape(bill.document_ref)} · до ${dateLabel(bill.due_date)}</small></span>
      <span class="row-money">${money(bill.amount_minor - bill.settled_minor)}</span>
      <button type="button" class="text-button" data-prompt="Оплати ${escape(bill.document_ref)}" aria-label="Подготовить оплату ${escape(bill.document_ref)}">Оплатить</button></li>`).join('')}</ul>`;
}

function orderCard(order) {
    const key = escape(order.id);
    const warnings = (order.warnings ?? []).map((warning) => `<p class="warning">${escape(warning)}</p>`).join('');
    const actions = order.status === 'draft' ? `<div class="order-actions">
      ${order.blocked ? '' : `<button type="button" class="action-button" data-confirm="${key}" data-account="${escape(order.account_id)}">Подтвердить по SMS</button>`}
      <button type="button" class="text-button" data-cancel="${key}">Отменить</button></div>` : '';
    return `<article class="order-card" data-order="${key}"><h3>${money(order.amount_minor)} · ${escape(order.counterparty_name)}</h3>
      <p>${orderStatuses[order.status]}${order.document_ref ? ` · ${escape(order.document_ref)}` : ''}</p>${warnings}${actions}</article>`;
}

// Structured answer from the assistant; the server sends money already formatted.
function chatCard(card) {
    const tone = (value) => value ? ` tone-${escape(value)}` : '';
    const hero = card.hero ? `<div class="chat-hero${tone(card.hero.tone)}"><span>${escape(card.hero.label)}</span><strong>${escape(card.hero.value)}</strong></div>` : '';
    const rows = card.rows?.length ? `<dl class="chat-rows">${card.rows.map((row) =>
        `<div><dt>${escape(row.label)}</dt><dd class="${tone(row.tone)}">${escape(row.value)}</dd></div>`).join('')}</dl>` : '';
    const items = card.items?.length ? `<ul class="chat-items">${card.items.map((item) => `<li>
      <span class="chat-item-copy"><strong>${escape(item.title)}</strong>${item.subtitle ? `<small>${escape(item.subtitle)}</small>` : ''}
        ${item.badge ? `<span class="chat-badge${tone(item.badge.tone)}">${escape(item.badge.text)}</span>` : ''}</span>
      <span class="chat-item-side">${item.amount ? `<span class="chat-amount${tone(item.tone)}">${escape(item.amount)}</span>` : ''}
        ${item.prompt ? `<button type="button" class="text-button" data-prompt="${escape(item.prompt)}">${escape(item.action ?? 'Выбрать')}</button>` : ''}</span></li>`).join('')}</ul>` : '';
    const notes = (card.notes ?? []).map((note) => `<p class="chat-note${tone(note.tone)}">${escape(note.text)}</p>`).join('');
    const choices = card.choices?.length ? `<div class="chat-choices">${card.choices.map((choice) =>
        choice.open ? `<a class="text-button" href="#calendar">${escape(choice.label)}</a>`
            : `<button type="button" class="text-button" data-prompt="${escape(choice.prompt)}">${escape(choice.label)}</button>`).join('')}</div>` : '';
    return `<article class="chat-card">${card.title ? `<h3>${escape(card.title)}</h3>` : ''}${hero}${items}${rows}${notes}${choices}</article>`;
}

function calendarMarkup(data) {
    calendarDay ??= data.company.business_date;
    const events = calendarEvents(data);
    const monthText = months.format(new Date(`${calendarDay}T00:00:00Z`));
    const cells = monthDays(calendarDay).map((day) => {
        if (!day) return '<div class="calendar-blank" aria-hidden="true"></div>';
        const dayEvents = events.get(day) ?? [];
        const types = [...new Set(dayEvents.map(({ type }) => type))];
        const label = [dateLabel(day), ...types.map((type) => `${eventLabels[type]} ${dayEvents.filter((event) => event.type === type).length}`)].join(', ');
        const marks = types.map((type) => `<i class="calendar-dot ${type}"></i>`).join('');
        const today = day === data.company.business_date ? ' aria-current="date"' : '';
        const selected = day === calendarDay;
        return `<button type="button" class="calendar-day" data-date="${day}" aria-label="${escape(label)}" aria-pressed="${selected}" tabindex="${selected ? '0' : '-1'}"${today}>
          <span>${Number(day.slice(8))}</span><span class="calendar-dots" aria-hidden="true">${marks}</span></button>`;
    }).join('');
    const legend = Object.entries(eventLabels).map(([type, label]) => `<span><i class="calendar-dot ${type}"></i>${label}</span>`).join('');
    const selectedEvents = events.get(calendarDay) ?? [];
    const details = selectedEvents.length ? `<ul class="rows calendar-events">${selectedEvents.map((event) => {
        const status = event.overdue ? 'Просрочено' : eventLabels[event.type];
        const signed = `${event.amount > 0 ? '+' : '−'}${money(Math.abs(event.amount))}`;
        return `<li class="row"><span class="avatar calendar-event-icon ${event.type}">${icon(event.type === 'due' ? 'document' : event.amount > 0 ? 'credit' : 'debit')}</span>
          <span class="row-copy"><strong>${escape(event.title)}</strong><small${event.overdue ? ' class="error"' : ''}>${status}${event.document ? ` · ${escape(event.document)}` : ''}</small></span>
          <span class="row-money${event.amount > 0 ? ' positive' : ''}">${signed}</span>
          ${event.type === 'due' ? `<button type="button" class="text-button" data-prompt="Оплати ${escape(event.document)}" aria-label="Подготовить оплату ${escape(event.document)}">Оплатить</button>` : ''}</li>`;
    }).join('')}</ul>` : '<p class="empty">На этот день событий нет.</p>';

    return `<section class="panel calendar-panel" aria-label="Месяц">
      <header class="calendar-head"><div class="calendar-month-control">
        <button type="button" class="calendar-nav" data-month="-1" aria-label="Предыдущий месяц">${icon('previous')}</button>
        <h2>${escape(monthText)}</h2>
        <button type="button" class="calendar-nav" data-month="1" aria-label="Следующий месяц">${icon('next')}</button></div>
        <button type="button" class="text-button" data-calendar-today>К дате демо</button></header>
      <div class="calendar-grid calendar-week" aria-hidden="true">${weekdays.map((day) => `<span>${day}</span>`).join('')}</div>
      <div class="calendar-grid" aria-label="Дни месяца">${cells}</div>
      <div class="calendar-legend" aria-label="Типы событий">${legend}</div></section>
      <section class="panel" aria-label="События выбранного дня"><header class="section-head"><h2>${dateLabel(calendarDay)}</h2>${calendarDay === data.company.business_date ? '<span class="calendar-date-hint">Дата демо</span>' : ''}</header>${details}</section>`;
}

function render() {
    if (!dashboard) return;
    const { company, accounts, summary, transactions, bills, orders } = dashboard;
    const account = accounts.find(({ id }) => id === dashboard.accountId);
    byId('company-sidebar').textContent = company.name;
    byId('context-date').textContent = `${company.name} · ${dateLabel(company.business_date)}`;
    byId('assistant-account').textContent = account.name;
    accountSelect.innerHTML = accounts.map(({ id, name }) => `<option value="${escape(id)}">${escape(name)}</option>`).join('');
    accountSelect.value = account.id;
    accountSelect.disabled = false;
    if (view === 'calendar') {
        content.innerHTML = calendarMarkup(dashboard);
    } else if (view === 'history') {
        content.innerHTML = `<section class="panel"><header class="section-head"><h2>Выписка</h2></header>${transactionRows(transactions)}</section>`;
    } else if (view === 'payments') {
        content.innerHTML = `<section class="panel"><header class="section-head"><h2>Счета к оплате</h2></header>${openBills(bills)}</section>
          <section class="panel"><header class="section-head"><h2>Поручения</h2></header>
          ${orders.length ? `<div class="order-list">${orders.map(orderCard).join('')}</div>` : '<p class="empty">По этому счёту ещё нет поручений.</p>'}</section>`;
    } else {
        content.innerHTML = `<section class="balance-card" aria-label="Доступный баланс">
          <p class="balance-label">Доступный баланс</p><p class="balance-value">${money(account.available_balance_minor)}</p>
          <p class="balance-footer">${icon('building')} ${escape(account.name)}${account.held_minor ? ` · удержано ${money(account.held_minor)}` : ''}</p>
          </section><section class="metrics" aria-label="Показатели за месяц">
          <div class="panel metric"><p class="metric-label">Поступления</p><strong class="positive">${money(summary.incoming)}</strong></div>
          <div class="panel metric"><p class="metric-label">Списания</p><strong>${money(summary.outgoing)}</strong></div>
          <div class="panel metric"><p class="metric-label">К оплате</p><strong>${money(summary.outstanding)}</strong></div></section>
          <section class="panel"><header class="section-head"><h2>Последние операции</h2><a href="#history">Вся история</a></header>${transactionRows(transactions.slice(0, 5))}</section>`;
    }
}

function changeView() {
    const hash = location.hash.slice(1).split('?')[0];
    reminderProcessed = false;
    view = Object.hasOwn(views, hash) ? hash : 'overview';
    document.body.dataset.view = view;
    byId('page-title').textContent = views[view][0];
    byId('page-subtitle').textContent = views[view][1];
    document.querySelectorAll('[data-tab]').forEach((link) => {
        if (link.dataset.tab === view) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    });
    render();
    applyReminderTarget();
    if (view === 'assistant') scrollChat();
}

function applyReminderTarget() {
    if (!dashboard || reminderProcessed) return;
    const [, query] = location.hash.slice(1).split('?');
    if (!query) return;
    const params = new URLSearchParams(query);
    const targetAccount = params.get('account');
    if (!dashboard.accounts.some(({ id }) => id === targetAccount)) return;
    if (dashboard.accountId !== targetAccount) {
        if (accountId !== targetAccount) {
            accountId = targetAccount;
            refresh().catch(showDashboardError);
        }
        return;
    }

    reminderProcessed = true;
    if (view === 'assistant' && params.has('pay')) {
        const bill = dashboard.bills.find(({ document_ref }) => document_ref === params.get('pay'));
        if (bill && ['open', 'partially_paid'].includes(bill.status)) {
            chatInput.value = `Оплати ${bill.document_ref}`;
            chatInput.focus();
        } else {
            appendMessage('Этот счёт уже закрыт или недоступен.', 'assistant');
        }
    }
    if (view === 'calendar' && /^\d{4}-\d{2}-\d{2}$/.test(params.get('date') ?? '')) {
        const date = params.get('date');
        const parsed = new Date(`${date}T00:00:00Z`);
        if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date) {
            selectCalendarDay(date, '[aria-pressed="true"][data-date]');
        }
    }
}

function selectCalendarDay(day, focus) {
    calendarDay = day;
    render();
    content.querySelector(focus)?.focus();
}

async function refresh() {
    const requested = accountId;
    const result = await api(`/api/dashboard?account=${encodeURIComponent(requested)}`);
    if (accountId !== requested) return;
    dashboard = result;
    render();
    applyReminderTarget();
}

function showDashboardError(error) {
    accountSelect.disabled = !dashboard;
    if (dashboard) accountSelect.value = dashboard.accountId;
    const problem = document.createElement('p');
    problem.className = 'error';
    problem.textContent = error.message;
    content.prepend(problem);
}

function scrollChat() {
    conversation.scrollTop = conversation.scrollHeight;
}

function appendMessage(text, sender) {
    const message = document.createElement('p');
    message.className = `message ${sender}-message`;
    message.textContent = text;
    conversation.append(message);
    scrollChat();
    return message;
}

let conversationId = null;
async function sendMessage(message) {
    if (pending || !message || !dashboard) return;
    pending = true;
    const senderAccount = dashboard.accountId;
    byId('send').disabled = true;
    chatInput.value = '';
    appendMessage(message, 'user');
    const waiting = appendMessage('Готовлю ответ…', 'assistant');
    try {
        const { reply, order, card, lead, results, conversationId: updatedId } = await api('/api/chat', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, accountId: senderAccount, conversationId }),
        });
        if (updatedId) conversationId = updatedId;
        const answers = results?.length ? [...(lead ? [{ reply: lead }] : []), ...results] : [{ reply, card, order }];
        for (const [index, answer] of answers.entries()) {
            const line = index ? appendMessage(answer.card?.lead ?? answer.reply, 'assistant') : waiting;
            if (!index) line.textContent = answer.card?.lead ?? answer.reply;
            const markup = (answer.card ? chatCard(answer.card) : '') + (answer.order ? orderCard(answer.order) : '');
            if (markup) line.insertAdjacentHTML('afterend', markup);
        }
    } catch (error) {
        waiting.textContent = error.message;
    } finally {
        pending = false;
        byId('send').disabled = false;
        scrollChat();
    }
    if (view === 'payments') refresh().catch(showDashboardError);
}

// The server moves money only with a code from SMS; in the sandbox the SMS text comes back and is shown in the card.
async function requestCode(button, orderId, orderAccount) {
    button.disabled = true;
    const card = button.closest('.order-card');
    try {
        const { sms } = await api(`/api/orders/${encodeURIComponent(orderId)}/sms`, {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accountId: orderAccount }),
        });
        card.querySelector('.sms-box')?.remove();
        card.querySelector('.order-actions').insertAdjacentHTML('beforebegin', `<div class="sms-box">
          <p class="sms-message"><small>SMS · ${escape(sms.to)}</small>${escape(sms.text)}</p>
          <form class="code-form" data-code="${escape(orderId)}" data-account="${escape(orderAccount)}">
            <label class="sr-only" for="code-${escape(orderId)}">Код из SMS</label>
            <input id="code-${escape(orderId)}" name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="\\d{6}" placeholder="Код из SMS" required>
            <button type="submit" class="action-button">Подтвердить</button></form></div>`);
        card.querySelector('.code-form input').focus();
        button.textContent = 'Отправить код ещё раз';
        button.className = 'text-button';
    } catch (error) {
        appendMessage(error.message, 'assistant');
    } finally {
        button.disabled = false;
    }
}

async function updateOrder(button, action, orderId, body) {
    button.disabled = true;
    try {
        const order = await api(`/api/orders/${encodeURIComponent(orderId)}/${action}`, body
            ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method: 'POST' });
        document.querySelectorAll('[data-order]').forEach((card) => {
            if (card.dataset.order === orderId) card.outerHTML = orderCard(order);
        });
        const message = action === 'confirm' ? 'Платёж подтверждён кодом из SMS и проведён. Баланс и выписка обновлены.' : 'Черновик отменён.';
        appendMessage(message, 'assistant');
        await refresh();
        void reminders.refresh();
    } catch (error) {
        const detail = document.createElement('p');
        detail.className = 'warning';
        detail.setAttribute('role', 'alert');
        detail.textContent = error.message;
        button.closest('.order-card')?.append(detail);
        appendMessage(error.message, 'assistant');
    } finally {
        button.disabled = false;
    }
}

window.addEventListener('hashchange', changeView);
navigator.serviceWorker?.addEventListener('message', (event) => {
    if (event.data?.type === 'finpilot-open-reminder') changeView();
});
accountSelect.addEventListener('change', async () => {
    accountId = accountSelect.value;
    accountSelect.disabled = true;
    try {
        await refresh();
        const account = dashboard.accounts.find(({ id }) => id === dashboard.accountId);
        appendMessage(`Выбран счёт «${account.name}».`, 'assistant');
    } catch (error) {
        accountId = dashboard?.accountId ?? 'acc_main';
        showDashboardError(error);
    }
});
chatForm.addEventListener('submit', (event) => {
    event.preventDefault();
    sendMessage(chatInput.value.trim());
});
document.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.dataset.prompt) {
        if (button.closest('#main-panel')) location.hash = 'assistant';
        sendMessage(button.dataset.prompt);
    }
    if (button.dataset.confirm) requestCode(button, button.dataset.confirm, button.dataset.account);
    if (button.dataset.cancel) updateOrder(button, 'cancel', button.dataset.cancel);
    if (button.dataset.date) selectCalendarDay(button.dataset.date, '[aria-pressed="true"][data-date]');
    if (button.dataset.month) selectCalendarDay(moveMonth(calendarDay, Number(button.dataset.month)), `[data-month="${button.dataset.month}"]`);
    if (button.hasAttribute('data-calendar-today')) selectCalendarDay(dashboard.company.business_date, '[data-calendar-today]');
});
document.addEventListener('submit', (event) => {
    const form = event.target.closest('.code-form');
    if (!form) return;
    event.preventDefault();
    updateOrder(form.querySelector('button'), 'confirm', form.dataset.code,
        { accountId: form.dataset.account, method: 'sms', code: form.elements.code.value.trim() });
});
content.addEventListener('keydown', (event) => {
    const date = event.target.dataset.date;
    const offsets = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!date || !Object.hasOwn(offsets, event.key)) return;
    event.preventDefault();
    selectCalendarDay(addDays(date, offsets[event.key]), '[aria-pressed="true"][data-date]');
});

changeView();
refresh().catch(showDashboardError);
