import { BankError } from './bank.mjs';
import { voiceProvider } from './chat-provider.mjs';

const maxUploadBytes = 1024 * 1024;
const maxJsonBytes = 4 * Math.ceil(maxUploadBytes / 3) + 32;

// A recording cannot be masked like text, so voice works only through the local faster-whisper server
// (scripts/whisper-server.py, FINPILOT_STT_URL) and never goes to a cloud model.
// Without it the app shows that voice input is under maintenance and offers to type.
export const voiceMaintenance = 'Голосовой ввод временно недоступен: ведутся технические работы. Напишите запрос текстом.';
const maintenance = () => Object.assign(new BankError(voiceMaintenance, 503), { code: 'VOICE_MAINTENANCE' });

// Whether the local recognition server answers right now.
export async function voiceStatus() {
    const provider = voiceProvider();
    if (!provider) return { enabled: false, message: voiceMaintenance };
    try {
        const response = await fetch(provider.health, { redirect: 'error', signal: AbortSignal.timeout(2000),
            headers: provider.key ? { Authorization: `Bearer ${provider.key}` } : {} });
        if (response.ok) return { enabled: true, local: true };
    } catch {
        // Not running or not reachable: the same maintenance message.
    }
    console.warn('[Whisper] Локальное распознавание речи не отвечает: голосовой ввод отключён.');
    return { enabled: false, message: voiceMaintenance };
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

// Length of an M4A recording from its movie header (mvhd); null if the header is missing.
export function audioSeconds(bytes) {
    const at = bytes.indexOf('mvhd');
    if (at < 0 || at + 24 > bytes.length) return null;
    const version = bytes[at + 4];
    if (version === 1 && at + 36 > bytes.length) return null;
    const timescale = version === 1 ? bytes.readUInt32BE(at + 24) : bytes.readUInt32BE(at + 16);
    const duration = version === 1 ? Number(bytes.readBigUInt64BE(at + 28)) : bytes.readUInt32BE(at + 20);
    return timescale ? duration / timescale : null;
}

// The plan's voice allowance is checked before the recording leaves the server and counted after it is recognised.
export async function transcribe(request, allowance) {
    const provider = voiceProvider();
    if (!provider) throw maintenance();
    allowance?.check();
    const file = await recordingFile(request);
    const bytes = Buffer.from(await file.arrayBuffer());
    // Without a header the length is estimated from the size: the app records AAC at 128 kbit/s (HIGH_QUALITY preset).
    const seconds = audioSeconds(bytes) ?? bytes.length / 16000;
    const body = new FormData();
    body.append('file', file, 'command.m4a');
    body.append('model', provider.model);
    body.append('language', 'ru');
    let message;
    try {
        // A local model on a laptop processor needs a few seconds, more on the first recording.
        const result = await fetch(provider.endpoint, { method: 'POST', body, redirect: 'error', signal: AbortSignal.timeout(60000),
            headers: provider.key ? { Authorization: `Bearer ${provider.key}` } : {} });
        if (!result.ok) {
            console.warn(`[Whisper] Ошибка распознавания речи: HTTP ${result.status}.`);
            throw new BankError('Не удалось распознать запись. Попробуйте ещё раз или напишите запрос текстом.', 502);
        }
        message = (await result.json()).text?.trim();
    } catch (error) {
        if (error instanceof BankError) throw error;
        const timeout = error.name === 'TimeoutError';
        console.warn(`[Whisper] Распознавание речи: ${timeout ? 'тайм-аут' : 'сервер не отвечает'}.`);
        if (!timeout) throw maintenance();
        throw new BankError('Распознавание речи не успело обработать запись. Попробуйте ещё раз.', 504);
    }
    if (!message || message.length > 800) throw new BankError('Не удалось разобрать короткую голосовую команду.');
    allowance?.spend(seconds);
    return { message, seconds: Math.round(seconds), service: 'Whisper' };
}
