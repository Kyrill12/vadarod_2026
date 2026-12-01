const { getDefaultConfig } = require('expo/metro-config');

const config = getDefaultConfig(__dirname);
const enableNativeNotifications = process.env.EAS_BUILD === 'true' || process.env.FINPILOT_NATIVE_NOTIFICATIONS === '1';

module.exports = enableNativeNotifications ? config : {
    ...config,
    resolver: {
        ...config.resolver,
        resolveRequest(context, moduleName, platform) {
            // Expo Go runs the app without the native dependencies of the notifications package.
            const request = moduleName === './src/notifications' ? './src/notifications.web.js' : moduleName;
            return context.resolveRequest(context, request, platform);
        },
    },
};
