function localEndpoint(value, route) {
    value = value?.trim();
    if (!value) return null;
    try {
        const url = new URL(value);
        if (!['http:', 'https:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
            || url.username || url.password || url.search || url.hash) return null;
        return new URL(url.pathname.replace(/\/+$/, '') + route, url.origin).href;
    } catch {
        return null;
    }
}

export function chatProviders() {
    const providers = [];
    const modern = process.env.FINPILOT_LOCAL_CHAT_URL;
    const endpoint = modern ? localEndpoint(modern, '/chat/completions')
        : localEndpoint(process.env.FINPILOT_LLM_URL, '/v1/chat/completions');
    const model = process.env.FINPILOT_LOCAL_CHAT_MODEL?.trim() || process.env.FINPILOT_LLM_MODEL?.trim() || 'qwen2.5:3b';
    if (endpoint) providers.push({ name: 'Ollama', local: true, endpoint, model, key: process.env.FINPILOT_LOCAL_CHAT_KEY?.trim() });
    if (process.env.FINPILOT_PRIVATE_DEMO === '1' || process.env.FINPILOT_ALLOW_CLOUD_AI !== '1') return providers;
    const aiai = process.env.AIAI_API_KEY?.trim();
    const key = process.env.OPENAI_API_KEY?.trim();
    if (aiai) providers.push({ name: 'AIAI.BY', endpoint: 'https://api.aiai.by/v1/chat/completions',
        model: process.env.AIAI_MODEL?.trim() || 'gemini-3.5-flash-lite', key: aiai });
    else if (key) providers.push({ name: 'OpenAI', endpoint: 'https://api.openai.com/v1/responses',
        model: process.env.OPENAI_MODEL || 'gpt-6.2-sol', key, responses: true });
    return providers;
}

export function voiceProvider() {
    const modern = process.env.FINPILOT_LOCAL_VOICE_URL;
    const endpoint = modern ? localEndpoint(modern, '/audio/transcriptions')
        : localEndpoint(process.env.FINPILOT_STT_URL, '/v1/audio/transcriptions');
    return endpoint ? { endpoint, health: new URL('/health', endpoint).href,
        model: process.env.FINPILOT_LOCAL_VOICE_MODEL?.trim() || process.env.FINPILOT_STT_MODEL?.trim() || 'small',
        key: process.env.FINPILOT_LOCAL_VOICE_KEY?.trim() } : null;
}
