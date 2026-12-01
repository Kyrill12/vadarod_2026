import { requireOptionalNativeModule } from 'expo';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';

let ready;
function prepare() {
    ready ??= (async () => {
        // The package entry point also loads its push modules. Some Expo Go builds lack those native dependencies.
        if (Constants.executionEnvironment === ExecutionEnvironment.StoreClient ||
            !requireOptionalNativeModule('ExpoApplication') ||
            !requireOptionalNativeModule('ExpoNotificationScheduler')) return null;
        const notifications = await import('expo-notifications');
        notifications.setNotificationHandler({
            handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
        });
        // Android 13 asks for the permission only once a channel exists.
        if (Platform.OS === 'android') {
            await notifications.setNotificationChannelAsync('payments', { name: 'Платежи', importance: notifications.AndroidImportance.HIGH });
        }
        const { granted } = await notifications.requestPermissionsAsync();
        return granted ? notifications : null;
    })().catch(() => null);
    return ready;
}

export async function notify(title, body) {
    try {
        const notifications = await prepare();
        if (notifications) await notifications.scheduleNotificationAsync({ content: { title, body }, trigger: null });
    } catch {
        // A missing permission or an unsupported client simply means no system banner; the app still shows everything.
    }
}
