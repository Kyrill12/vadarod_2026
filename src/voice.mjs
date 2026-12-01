import { BankError } from './bank.mjs';
import { cloudAiAllowed } from './ai-privacy.mjs';

const maxUploadBytes = 1024 * 1024;
const maxJsonBytes = 4 * Math.ceil(maxUploadBytes / 3) + 32;

export function voiceKey() {
    if (!cloudAiAllowed()) {
        throw new BankError('В локальном режиме облачное распознавание отключено. Введите команду текстом.', 503);
    }
    const apiKey = process.env.AIAI_API_KEY?.trim();
    if (!apiKey) throw new BankError('Для голосового ввода настройте AIAI_API_KEY на сервере.', 503);
    return apiKey;
}

async function recordingFile(request) {
    const contentType = request.headers['content-type'] ?? '';
    const json = /^application\/json(?:\s*;|$)/i.test(contentType);
    if (!json && !/^multipart\/form-data\s*;/i.test(contentType)) {
        throw new BankError('Ожидается аудиозапись.', 415);
    }
    const chunks = [];
    let bytes = 0;
    const limit = json ? maxJsonBytes : maxUploadBytes;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > limit) throw new BankError('Аудиозапись слишком большая.', 413);
        chunks.push(chunk);
    }
    const body = Buffer.concat(chunks, bytes);
    let file;
    try {
        if (json) {
            const audio = JSON.parse(body.toString('utf8'))?.audio;
            if (typeof audio !== 'string' || !audio || audio.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(audio)) {
                throw new Error('Invalid base64 audio.');
            }
            file = new File([Buffer.from(audio, 'base64')], 'command.m4a', { type: 'audio/mp4' });
        } else {
            const upload = await new Response(body, { headers: { 'Content-Type': contentType } }).formData();
            file = upload.get('file');
        }
    } catch {
        throw new BankError('Не удалось прочитать аудиозапись.');
    }
    if (!(file instanceof File) || !file.size || file.type !== 'audio/mp4') {
        throw new BankError('Ожидается непустая запись в формате M4A.', 415);
    }
    if (file.size > maxUploadBytes) throw new BankError('Аудиозапись слишком большая.', 413);
    return file;
}

export async function transcribe(request) {
    const apiKey = voiceKey();
    const file = await recordingFile(request);
    const body = new FormData();
    body.append('file', file, 'command.m4a');
    body.append('model', 'gpt-4o-mini-transcribe');
    let message;
    try {
        const result = await fetch('https://api.aiai.by/v1/audio/transcriptions', {
            method: 'POST', redirect: 'error', headers: { Authorization: `Bearer ${apiKey}` },
            body, signal: AbortSignal.timeout(12000),
        });
        if (!result.ok) {
            console.warn(`[AIAI.BY] Ошибка распознавания речи: HTTP ${result.status}.`);
            throw new BankError('Сервис распознавания речи отклонил запрос.', 502);
        }
        message = (await result.json()).text?.trim();
    } catch (error) {
        if (error instanceof BankError) throw error;
        const timeout = error.name === 'TimeoutError';
        console.warn(`[AIAI.BY] Распознавание речи: ${timeout ? 'тайм-аут' : 'ошибка ответа'}.`);
        throw new BankError(timeout ? 'AIAI.BY не успел распознать запись. Попробуйте ещё раз.'
            : 'Сервер ФинПилота не получил ответ от AIAI.BY.', 502);
    }
    if (!message || message.length > 800) throw new BankError('Не удалось разобрать короткую голосовую команду.');
    return { message };
}
