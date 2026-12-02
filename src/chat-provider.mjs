import { cloudAiAllowed } from './ai-privacy.mjs';

function localEndpoint(variable, route) {
    const value = process.env[variable]?.trim();
    if (!value) return null;
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
            || url.username || url.password || url.search || url.hash) return null;
        return new URL(url.pathname.replace(/\/$/, '') + route, url.origin).href;
    } catch {
        return null;
    }
}

export function chatProvider() {
    const endpoint = localEndpoint('FINPILOT_LOCAL_CHAT_URL', '/chat/completions');
    const model = process.env.FINPILOT_LOCAL_CHAT_MODEL?.trim();
    if (endpoint && model) return { name: 'Qwen', endpoint, model, key: process.env.FINPILOT_LOCAL_CHAT_KEY?.trim() };
    if (process.env.FINPILOT_LOCAL_CHAT_URL || !cloudAiAllowed()) return null;
    const aiai = process.env.AIAI_API_KEY?.trim();
    if (aiai) return { name: 'AIAI.BY', endpoint: 'https://api.aiai.by/v1/chat/completions',
        model: process.env.AIAI_MODEL?.trim() || 'gemini-3.5-flash-lite', key: aiai };
    const key = process.env.OPENAI_API_KEY?.trim();
    return key ? { name: 'OpenAI', endpoint: 'https://api.openai.com/v1/responses', model: process.env.OPENAI_MODEL || 'gpt-6.2-sol', key, responses: true } : null;
}

export function voiceProvider() {
    const endpoint = localEndpoint('FINPILOT_LOCAL_VOICE_URL', '/audio/transcriptions');
    if (endpoint) return { name: 'Whisper', endpoint, model: process.env.FINPILOT_LOCAL_VOICE_MODEL?.trim() || 'whisper-1',
        key: process.env.FINPILOT_LOCAL_VOICE_KEY?.trim(), timeout: 60_000 };
    const key = process.env.AIAI_API_KEY?.trim();
    return !process.env.FINPILOT_LOCAL_VOICE_URL && cloudAiAllowed() && key
        ? { name: 'AIAI.BY', endpoint: 'https://api.aiai.by/v1/audio/transcriptions', model: 'gpt-4o-mini-transcribe', key, timeout: 12_000 } : null;
}
