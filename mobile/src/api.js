import Constants from 'expo-constants';
import { Platform } from 'react-native';

const PORT = 4173;

// The simulator shares the Mac's localhost; a real phone reaches the server by the computer's address,
// which Expo already knows because the phone loaded the app from it.
function candidates() {
    if (process.env.EXPO_PUBLIC_API_URL) return [process.env.EXPO_PUBLIC_API_URL.replace(/\/$/, '')];
    if (Platform.OS === 'web') return [`http://${globalThis.location?.hostname || 'localhost'}:${PORT}`];
    const host = Constants.expoConfig?.hostUri?.split(':')[0];
    return [`http://localhost:${PORT}`, ...(host && host !== 'localhost' ? [`http://${host}:${PORT}`] : [])];
}

let baseUrl;

async function request(url, options, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        const response = await fetch(url, { ...options, signal: controller.signal });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            throw Object.assign(new Error(result.error ?? 'Не удалось выполнить запрос.'), { status: response.status, code: result.code });
        }
        return result;
    } finally {
        clearTimeout(timer);
    }
}

async function resolveBase(path) {
    for (const url of candidates()) {
        try {
            const result = await request(`${url}${path}`, undefined, 3000);
            baseUrl = url;
            return result;
        } catch {
            // Try the next address.
        }
    }
    throw new Error(`Нет связи с сервером ФинПилота. Запустите «npm start» в папке проекта. Проверенные адреса: ${candidates().join(', ')}.`);
}

export async function api(path, options) {
    if (!baseUrl) {
        if (options?.method && options.method !== 'GET') await resolveBase('/api/dashboard');
        else return resolveBase(path);
    }
    try {
        return await request(`${baseUrl}${path}`, options, 15000);
    } catch (error) {
        if (error.status) throw error;
        baseUrl = undefined;
        throw new Error('Нет связи с сервером ФинПилота. Проверьте, что он запущен.');
    }
}

export const post = (path, body) => api(path, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
});
