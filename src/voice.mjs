import { BankError } from './bank.mjs';

const maxUploadBytes = 1024 * 1024;

export async function transcribe(request) {
    const apiKey = process.env.AIAI_API_KEY?.trim();
    if (!apiKey) throw new BankError('Для голосового ввода настройте AIAI_API_KEY на сервере.', 503);
    const contentType = request.headers['content-type'] ?? '';
    if (!/^multipart\/form-data\s*;/i.test(contentType)) {
        throw new BankError('Ожидается аудиозапись.', 415);
    }

    const chunks = [];
    let bytes = 0;
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
        bytes += chunk.length;
        if (bytes > maxUploadBytes) throw new BankError('Аудиозапись слишком большая.', 413);
        chunks.push(chunk);
    }
    let file;
    try {
        const upload = await new Response(Buffer.concat(chunks), { headers: { 'Content-Type': contentType } }).formData();
        file = upload.get('file');
    } catch {
        throw new BankError('Не удалось прочитать аудиозапись.');
    }
    if (!(file instanceof File) || !file.size || file.type !== 'audio/mp4') {
        throw new BankError('Ожидается непустая запись в формате M4A.', 415);
    }
    const body = new FormData();
    body.append('file', file, 'command.m4a');
    body.append('model', 'gpt-4o-mini-transcribe');
    let message;
    try {
        const result = await fetch('https://api.aiai.by/v1/audio/transcriptions', {
            method: 'POST', headers: { Authorization: `Bearer ${apiKey}` },
            body, signal: AbortSignal.timeout(12000),
        });
        if (!result.ok) {
            console.warn(`[AIAI.BY] Ошибка распознавания речи: HTTP ${result.status}.`);
            throw new BankError('Сервис распознавания речи отклонил запрос.', 502);
        }
        message = (await result.json()).text?.trim();
    } catch (error) {
        if (error instanceof BankError) throw error;
        throw new BankError('Сервис распознавания речи недоступен. Попробуйте ещё раз.', 502);
    }
    if (!message || message.length > 800) throw new BankError('Не удалось разобрать короткую голосовую команду.');
    return { message };
}
