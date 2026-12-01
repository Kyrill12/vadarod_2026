import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

// Local notifications only: they work in Expo Go, unlike remote push, and the app raises them itself.
Notifications.setNotificationHandler({
    handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

let ready;
function prepare() {
    ready ??= (async () => {
        // Android 13 asks for the permission only once a channel exists.
        if (Platform.OS === 'android') {
            await Notifications.setNotificationChannelAsync('payments', { name: 'Платежи', importance: Notifications.AndroidImportance.HIGH });
        }
        const { granted } = await Notifications.requestPermissionsAsync();
        return granted;
    })().catch(() => false);
    return ready;
}

export async function notify(title, body) {
    try {
        if (!await prepare()) return;
        await Notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
    } catch {
        // A missing permission or an unsupported client simply means no system banner; the app still shows everything.
    }
}
