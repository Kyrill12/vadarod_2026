import Constants from 'expo-constants';
import { Platform } from 'react-native';

const PORT = 4173;
export const hosted = process.env.EXPO_PUBLIC_HOSTED === '1';
const configuredBase = process.env.EXPO_PUBLIC_API_URL?.trim().replace(/\/$/, '');
let accessToken;

export function setAccessToken(token) {
    accessToken = token;
}

// The simulator shares the Mac's localhost; a real phone reaches the server by the computer's address,
// which Expo already knows because the phone loaded the app from it.
function candidates() {
    if (configuredBase) return [configuredBase];
    if (Platform.OS === 'web') return [`http://${globalThis.location?.hostname || 'localhost'}:${PORT}`];
    const host = Constants.expoConfig?.hostUri?.split(':')[0];
    return [`http://localhost:${PORT}`, ...(host && host !== 'localhost' ? [`http://${host}:${PORT}`] : [])];
}

let baseUrl;

async function request(url, options, timeout) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
        const headers = { ...options?.headers };
        if (hosted && accessToken) headers.Authorization = `Bearer ${accessToken}`;
        const response = await fetch(url, { ...options, headers, signal: controller.signal });
        const result = await response.json().catch(() => null);
        if (!response.ok) {
            throw Object.assign(new Error(result?.error ?? 'Не удалось выполнить запрос.'), { status: response.status, code: result?.code });
        }
        if (hosted && !result) throw new Error('Сервер пока не готов. Попробуйте ещё раз.');
        return result ?? {};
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
        } catch (error) {
            if (configuredBase && error.status) throw error;
            // Try the next address.
        }
    }
    throw new Error(`Нет связи с сервером ФинПилота. Запустите «npm start» в папке проекта. Проверенные адреса: ${candidates().join(', ')}.`);
}

export async function api(path, options) {
    const voiceUpload = path === '/api/voice/transcribe';
    const timeout = voiceUpload ? 65_000 : path === '/api/chat' ? 50_000 : 15_000;
    if (hosted) {
        if (!configuredBase || !/^https:\/\/[a-z\d.-]+(?::\d+)?$/i.test(configuredBase)) {
            throw new Error('В сборке отсутствует HTTPS-адрес сервера ФинПилота.');
        }
        return request(`${configuredBase}${path}`, options, path.startsWith('/api/dashboard') ? 75000 : timeout);
    }
    if (!baseUrl) {
        if (options?.method && options.method !== 'GET') await resolveBase('/api/dashboard');
        else return resolveBase(path);
    }
    try {
        return await request(`${baseUrl}${path}`, options, timeout);
    } catch (error) {
        if (error.status) throw error;
        baseUrl = undefined;
        if (error.name === 'AbortError') throw new Error('Сервер ФинПилота не ответил вовремя. Попробуйте ещё раз.');
        if (voiceUpload) throw new Error('Запись не удалось отправить на сервер ФинПилота. Попробуйте ещё раз.');
        throw new Error('Нет связи с сервером ФинПилота. Проверьте, что он запущен.');
    }
}

// A full address for a link the phone opens itself, such as a report download.
export async function apiUrl(path) {
    if (!baseUrl) await resolveBase('/api/plan');
    return `${baseUrl}${path}`;
}

export const post = (path, body) => api(path, {
    method: 'POST',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
});
