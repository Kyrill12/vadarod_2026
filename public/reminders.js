import { formatMoney } from './money.js';

const preferenceKey = 'finpilot-reminder-enabled';
const seenKey = 'finpilot-reminder-seen';
const deliveredKey = 'finpilot-reminder-delivered';
const timeFormatter = new Intl.DateTimeFormat('ru-BY', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const supportsNotifications = typeof window.Notification?.requestPermission === 'function' && window.isSecureContext;
const browserHelp = 'Проверьте значок разрешений слева от адреса. Если его нет, откройте ФинПилот в отдельной вкладке Chrome или Edge.';

function savedTags(key) {
    try {
        const tags = JSON.parse(localStorage.getItem(key) ?? '[]');
        return new Set(Array.isArray(tags) ? tags : []);
    } catch { return new Set(); }
}

function remember(key, tags) {
    savePreference(key, JSON.stringify([...tags].slice(-250)));
}

function loadPreference(key) {
    try { return localStorage.getItem(key); } catch { return null; }
}

function savePreference(key, value) {
    try { localStorage.setItem(key, value); } catch { /* Notifications still work for this visit. */ }
}

function pushKey(text) {
    return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
}

function withDeadline(promise, milliseconds = 5000) {
    let timer;
    const deadline = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Браузер не ответил вовремя.')), milliseconds);
    });
    return Promise.race([promise, deadline]).finally(() => clearTimeout(timer));
}

export function initReminders(api) {
    const menu = document.getElementById('reminder-menu');
    const panel = document.getElementById('reminder-panel');
    const bell = document.getElementById('reminder-bell');
    const badge = document.getElementById('reminder-count');
    const items = document.getElementById('reminder-items');
    const toggle = document.getElementById('enable-reminders');
    const test = document.getElementById('test-reminder');
    const status = document.getElementById('reminder-status');
    let enabled = loadPreference(preferenceKey) === 'yes';
    let background = false;
    let events = [];
    let publicKey;
    let refreshPromise;
    let connecting;
    let permissionRequested = false;
    let waitingForPermission = false;
    let permissionHint = '';
    const registration = supportsNotifications && 'serviceWorker' in navigator ? navigator.serviceWorker.register('/notification-worker.js')
        .then(() => navigator.serviceWorker.ready).catch(() => null) : Promise.resolve(null);

    function updateStatus(extra = '') {
        const permission = supportsNotifications ? Notification.permission : 'unsupported';
        const active = enabled && permission === 'granted';
        const waiting = waitingForPermission && permission === 'default';
        toggle.disabled = permission === 'unsupported' || permission === 'denied' || waiting;
        toggle.textContent = waiting ? 'Ожидаем разрешение…' : active ? 'Выключить уведомления' : 'Включить уведомления';
        test.hidden = !active;
        status.textContent = extra || {
            unsupported: 'Системные уведомления здесь недоступны. Откройте ФинПилот в отдельной вкладке Chrome или Edge.',
            denied: 'Уведомления заблокированы. Откройте разрешения сайта рядом с адресом и выберите «Уведомления → Разрешить».',
            default: permissionHint || 'Браузер спросит разрешение после включения.',
            granted: active ? (background ? 'Уведомления могут приходить при закрытой вкладке.' : 'Уведомления работают, пока сайт открыт.') : '',
        }[permission];
    }

    function updateBadge() {
        const seen = savedTags(seenKey);
        const unseen = events.filter((event) => !seen.has(event.notification.tag)).length;
        badge.hidden = unseen === 0;
        badge.textContent = unseen > 99 ? '99+' : String(unseen);
        bell.setAttribute('aria-label', unseen ? `Напоминания, новых: ${unseen}` : 'Напоминания');
    }

    function renderEvents() {
        if (!panel.hidden) {
            const seen = savedTags(seenKey);
            for (const event of events) seen.add(event.notification.tag);
            remember(seenKey, seen);
        }
        updateBadge();
        if (!events.length) {
            const empty = document.createElement('p');
            empty.textContent = 'Открытых событий пока нет.';
            items.replaceChildren(empty);
            return;
        }
        const priority = (event) => event.notify ? 0 : event.overdue ? 1 : 2;
        const sorted = [...events].sort((a, b) => priority(a) - priority(b) || a.date.localeCompare(b.date));
        const list = document.createElement('ul');
        for (const event of sorted) {
            const row = document.createElement('li');
            const copy = document.createElement('div');
            const title = document.createElement('strong');
            const summary = document.createElement('small');
            const action = document.createElement('a');
            const label = event.type === 'due' ? 'Срок оплаты' : 'Поступление';
            title.textContent = `${label} · ${event.counterparty_name}`;
            summary.textContent = `${timeFormatter.format(new Date(`${event.date}T00:00:00Z`))} · ${formatMoney(event.amount_minor)}${event.overdue ? ' · Просрочено' : ''}`;
            action.href = event.notification.target;
            action.className = 'text-button';
            action.textContent = event.notification.pay ? 'Оплатить' : 'Открыть';
            copy.append(title, summary);
            row.append(copy, action);
            list.append(row);
        }
        items.replaceChildren(list);
    }

    async function display(payload) {
        const worker = await withDeadline(registration, 2000).catch(() => null);
        const options = {
            body: payload.body, tag: payload.tag, lang: 'ru',
            data: { target: payload.target }, actions: payload.pay ? [{ action: 'pay', title: 'Оплатить' }] : [],
        };
        if (worker) {
            await withDeadline(worker.showNotification(payload.title, options));
        } else {
            const notification = new Notification(payload.title, { body: options.body, tag: options.tag });
            notification.onclick = () => {
                const { hash } = new URL(payload.target, location.origin);
                if (hash === location.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
                else location.hash = hash;
                window.focus();
                notification.close();
            };
        }
    }

    async function toastDue() {
        if (!supportsNotifications || Notification.permission !== 'granted' || !enabled || background) return;
        const send = async () => {
            const delivered = savedTags(deliveredKey);
            for (const event of events) {
                const payload = event.notification;
                if (!event.notify || delivered.has(payload.tag)) continue;
                await display(payload);
                delivered.add(payload.tag);
                remember(deliveredKey, delivered);
            }
        };
        if (navigator.locks) await navigator.locks.request('finpilot-reminders', send);
        else await send();
    }

    function post(path, body) {
        return api(`/api/reminders/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body), signal: AbortSignal.timeout(5000) });
    }

    async function connectPush() {
        const worker = await withDeadline(registration);
        if (!worker?.pushManager || !publicKey) return;
        const key = pushKey(publicKey);
        let subscription = await withDeadline(worker.pushManager.getSubscription());
        if (subscription?.options.applicationServerKey && String(new Uint8Array(subscription.options.applicationServerKey)) !== String(key)) {
            await withDeadline(subscription.unsubscribe());
            subscription = null;
        }
        subscription ??= await withDeadline(worker.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }));
        if (!enabled) {
            await withDeadline(subscription.unsubscribe());
            return;
        }
        await post('subscribe', subscription.toJSON());
        background = enabled;
    }

    function startBackground() {
        if (!supportsNotifications || Notification.permission !== 'granted' || !enabled || background || connecting || !publicKey) return;
        connecting = connectPush().catch(() => { background = false; }).finally(() => {
            connecting = null;
            if (enabled) updateStatus();
        });
    }

    function enable() {
        permissionRequested = false;
        enabled = true;
        savePreference(preferenceKey, 'yes');
        updateStatus();
        startBackground();
        void refresh(true);
    }

    function refresh(connect = false) {
        if (refreshPromise) return refreshPromise;
        refreshPromise = (async () => {
            const result = await api('/api/reminders');
            events = result.events;
            publicKey = result.publicKey;
            renderEvents();
            if (connect) startBackground();
            await toastDue();
        })().catch(() => { if (!events.length) items.textContent = 'Не удалось загрузить напоминания.'; })
            .finally(() => { refreshPromise = null; });
        return refreshPromise;
    }

    function close() {
        panel.hidden = true;
        bell.setAttribute('aria-expanded', 'false');
    }

    bell.addEventListener('click', () => {
        if (!panel.hidden) return close();
        panel.hidden = false;
        bell.setAttribute('aria-expanded', 'true');
        renderEvents();
        updateStatus();
        void refresh();
    });
    menu.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && !panel.hidden) {
            close();
            bell.focus();
        }
    });
    document.addEventListener('click', (event) => {
        if (!menu.contains(event.target)) close();
        const action = event.target.closest('#reminder-items a');
        if (action) {
            close();
            if (action.hash === location.hash) window.dispatchEvent(new HashChangeEvent('hashchange'));
        }
    });

    toggle.addEventListener('click', async () => {
        if (Notification.permission === 'granted') {
            if (!enabled) return enable();
            enabled = background = false;
            savePreference(preferenceKey, 'no');
            updateStatus();
            try {
                await connecting;
                const worker = await withDeadline(registration);
                const subscription = await withDeadline(worker?.pushManager?.getSubscription());
                if (subscription) {
                    const results = await Promise.allSettled([withDeadline(subscription.unsubscribe()), post('unsubscribe', { endpoint: subscription.endpoint })]);
                    if (results.every((result) => result.status === 'rejected')) throw new Error('Не удалось отключить фоновую подписку.');
                }
            } catch {
                updateStatus('Не удалось отключить фоновую подписку. Можно запретить уведомления в разрешениях сайта.');
            }
            return;
        }

        permissionRequested = waitingForPermission = true;
        permissionHint = `Запрос отправлен. ${browserHelp}`;
        updateStatus();
        try {
            const decision = await Notification.requestPermission();
            if (decision === 'granted' && permissionRequested) enable();
            if (decision === 'default') permissionHint = `Разрешение ещё не выдано. ${browserHelp}`;
        } catch {
            permissionHint = `Браузер не показал запрос. ${browserHelp}`;
        } finally {
            waitingForPermission = false;
            updateStatus();
        }
    });

    test.addEventListener('click', async () => {
        const sample = events.find(({ notification }) => notification.pay)?.notification;
        const payload = sample ?? { title: 'ФинПилот · Напоминание', body: 'Откройте календарь, чтобы увидеть события.', target: '/#calendar', pay: false };
        try {
            await display({ ...payload, title: `Пробное · ${payload.title}`, tag: 'finpilot-test' });
            updateStatus('Пробное уведомление передано браузеру. Если баннера нет, проверьте центр уведомлений Windows.');
        } catch {
            updateStatus('Браузер не смог показать уведомление.');
        }
    });

    function syncPermission() {
        if (!supportsNotifications) return;
        if (permissionRequested && Notification.permission === 'granted') enable();
        else updateStatus();
    }

    navigator.permissions?.query({ name: 'notifications' }).then((permission) => {
        permission.addEventListener('change', syncPermission);
    }).catch(() => {});
    window.addEventListener('focus', syncPermission);

    updateStatus();
    void refresh(true);
    setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
    return { refresh };
}
