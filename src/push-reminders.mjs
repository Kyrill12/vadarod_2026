import { generateVAPIDKeys, sendNotification } from 'web-push';
import { listReminders, notificationPayload } from './reminders.mjs';

export function pushSubscription(value) {
    let url;
    try { url = new URL(value?.endpoint); } catch { return null; }
    const knownHost = ['fcm.googleapis.com', 'android.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'].includes(url.hostname)
        || url.hostname.endsWith('.notify.windows.com') || url.hostname.endsWith('.push.apple.com');
    const validKey = (key, length) => typeof key === 'string' && /^[A-Za-z0-9_-]+={0,2}$/.test(key) && Buffer.from(key, 'base64url').length === length;
    if (!knownHost || url.protocol !== 'https:' || url.port || url.username || url.password || url.hash || url.href.length > 2048
        || !validKey(value?.keys?.p256dh, 65) || !validKey(value?.keys?.auth, 16)) return null;
    return { endpoint: url.href, keys: { p256dh: value.keys.p256dh, auth: value.keys.auth } };
}

export function createPushStore(db) {
    db.exec(`CREATE TABLE IF NOT EXISTS push_keys (id INTEGER PRIMARY KEY CHECK (id = 1),
        public_key TEXT NOT NULL, private_key TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS push_subscriptions (endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL) STRICT;
        CREATE TABLE IF NOT EXISTS push_deliveries (endpoint TEXT NOT NULL REFERENCES push_subscriptions(endpoint) ON DELETE CASCADE,
        tag TEXT NOT NULL, PRIMARY KEY (endpoint, tag)) STRICT;`);
    const selectKeys = db.prepare('SELECT public_key AS publicKey, private_key AS privateKey FROM push_keys WHERE id = 1');
    if (!selectKeys.get()) {
        const keys = generateVAPIDKeys();
        db.prepare('INSERT OR IGNORE INTO push_keys VALUES (1, ?, ?)').run(keys.publicKey, keys.privateKey);
    }
    const upsert = db.prepare(`INSERT INTO push_subscriptions VALUES (?, ?, ?)
        ON CONFLICT(endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth`);
    const remove = db.prepare('DELETE FROM push_subscriptions WHERE endpoint = ?');
    const pending = db.prepare(`SELECT endpoint, p256dh, auth FROM push_subscriptions s WHERE NOT EXISTS
        (SELECT 1 FROM push_deliveries d WHERE d.endpoint = s.endpoint AND d.tag = ?)`);
    const mark = db.prepare(`INSERT OR IGNORE INTO push_deliveries SELECT endpoint, ? FROM push_subscriptions WHERE endpoint = ?`);
    return {
        keys: selectKeys.get(),
        add: ({ endpoint, keys }) => upsert.run(endpoint, keys.p256dh, keys.auth),
        remove: (endpoint) => remove.run(endpoint),
        pending: (tag) => pending.all(tag),
        mark: (tag, endpoint) => mark.run(tag, endpoint),
    };
}

export function startPushReminders(bank, send = sendNotification) {
    const store = bank.push;
    let running = false;

    async function sendDue() {
        if (running) return;
        running = true;
        try {
            const events = listReminders(bank).filter(({ notify }) => notify);
            for (const event of events) {
                const payload = notificationPayload(event);
                for (const { endpoint, p256dh, auth } of store.pending(payload.tag)) {
                    try {
                        await send({ endpoint, keys: { p256dh, auth } }, JSON.stringify(payload), {
                            TTL: 3600, timeout: 8000, vapidDetails: {
                                subject: process.env.FINPILOT_VAPID_SUBJECT || 'https://finpilot.example',
                                ...store.keys,
                            },
                        });
                        store.mark(payload.tag, endpoint);
                    } catch (error) {
                        if ([404, 410].includes(error.statusCode)) store.remove(endpoint);
                    }
                }
            }
        } finally {
            running = false;
        }
    }

    const tick = () => sendDue().catch((error) => console.error('Reminder scheduler:', error.message));
    setInterval(tick, 60_000).unref();
    tick();
    return tick;
}
