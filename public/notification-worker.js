function localTarget(target) {
    if (typeof target !== 'string' || !/^\/#(?:calendar|assistant)\?/.test(target)) return new URL('/#calendar', self.location.origin).href;
    return new URL(target, self.location.origin).href;
}

function show(payload) {
    return self.registration.showNotification(payload.title, {
        body: payload.body,
        tag: payload.tag,
        lang: 'ru',
        data: { target: payload.target },
        actions: payload.pay ? [{ action: 'pay', title: 'Оплатить' }] : [],
    });
}

self.addEventListener('push', (event) => {
    if (event.data) event.waitUntil(show(event.data.json()));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const target = localTarget(event.notification.data?.target);
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        const existing = windows.find((client) => new URL(client.url).origin === self.location.origin);
        if (existing) {
            // Set the URL even if the same reminder was opened earlier.
            if (existing.url === target) {
                existing.postMessage({ type: 'finpilot-open-reminder', target });
                return existing.focus();
            }
            const navigated = await existing.navigate(target);
            if (navigated) return navigated.focus();
        }
        return self.clients.openWindow(target);
    })());
});
