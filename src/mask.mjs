// Masking of a client's message before it leaves the server for the intent model.
// The model only decides what kind of question it is, so names, numbers and requisites are not needed there.

const legalForm = '(?:ООО|ОАО|ЗАО|ОДО|СООО|ИООО|ЧУП|ЧТУП|УП|АО|ИП)';
// JavaScript's \b only knows Latin letters, so word edges are spelled out for Cyrillic.
const start = '(?<![\\p{L}\\d])';
const end = '(?![\\p{L}\\d])';
const rule = (label, source, flags = 'gu') => [label, new RegExp(source.replaceAll('<', start).replaceAll('>', end), flags)];
const rules = [
    // Account numbers: Belarusian IBAN, with or without spaces.
    rule('[СЧЁТ]', '<BY\\s?\\d{2}(?:\\s?[A-Z0-9]{4}){6}>', 'giu'),
    rule('[EMAIL]', '[\\w.+-]+@[\\w-]+(?:\\.[\\w-]+)+'),
    rule('[ТЕЛЕФОН]', '(?:\\+375|<80)[\\s(-]*\\d{2}[\\s)-]*\\d{3}[\\s-]*\\d{2}[\\s-]*\\d{2}>'),
    // Company with its legal form: ООО «Ромашка», ИП Иванов.
    rule('[КОНТРАГЕНТ]', `<${legalForm}\\s*(?:\\[КОНТРАГЕНТ\\]|[«"][^»"]{1,60}[»"]|\\p{Lu}[\\p{L}-]*(?:\\s+\\p{Lu}[\\p{L}-]*)?)`),
    rule('[КОНТРАГЕНТ]', '[«"][^»"]{1,60}[»"]'),
    rule('[УНП]', '<\\d{9}>'),
    // Document numbers: RENT-10, INV-2024-05, № 123.
    rule('[ДОКУМЕНТ]', '<[A-ZА-ЯЁ]{2,}[-_]?\\d[\\p{L}\\d-]*|№\\s*[\\p{L}\\d-]+', 'giu'),
    rule('[СУММА]', '\\d[\\d\\s]*(?:[.,]\\d+)?\\s*(?:BYN|бел\\.?\\s*руб\\p{L}*|руб\\p{L}*|р\\.)', 'giu'),
    rule('[ЧИСЛО]', '\\d[\\d.,]*'),
];

// Words in names that say what kind of payee it is rather than who: "Зарплатный проект", "Условный налоговый получатель".
const generic = new Set(['проект', 'получатель', 'условный', 'налоговый', 'зарплатный', 'компания', 'группа', 'сервис']);

// A name is recognised by the beginnings of its words of five letters and more,
// so "Ромашке" and "Ромашкой" match the counterparty "ООО «Ромашка»".
// Shorter beginnings catch ordinary words: "Транс" would hide "транзакции".
function stems(name) {
    return name.replace(new RegExp(`^${legalForm}\\s+`, 'u'), '').replace(/[«»"]/gu, ' ')
        .split(/[^\p{L}]+/u).map((word) => word.toLowerCase()).filter((word) => word.length >= 5 && !generic.has(word))
        .map((word) => word.slice(0, Math.max(5, word.length - 2)));
}

const legalWord = new RegExp(`^${legalForm}$`, 'u');
// For messages that leave the bank (Telegram): "ИП Петров Сергей" → "ИП Пе*** Се***",
// enough to recognise your own payee, not enough to identify anyone.
export const hideName = (name) => String(name ?? '').replace(/[\p{L}\d]+/gu,
    (word) => legalWord.test(word) || word.length <= 2 ? word : `${word.slice(0, 2)}***`);
// "TR-140" → "•••40", an account → "счёт ••4915".
export const hideRef = (ref) => `•••${String(ref ?? '').slice(-2)}`;
export const hideAccount = (account) => `счёт ••${String(account?.number ?? '').slice(-4)}`;

// names: the client's company and counterparty names, whose mentions are masked even without a legal form.
export function maskText(text, names = []) {
    const known = [...new Set(names.filter(Boolean).flatMap(stems))];
    let result = text.replace(/\p{L}{5,}/gu, (word) => known.some((stem) => word.toLowerCase().startsWith(stem)) ? '[КОНТРАГЕНТ]' : word);
    // Short words of a name ("Демо" in "Демо Транс") are too common to hide alone, but next to the rest of the name they are part of it.
    const short = new Set(names.filter(Boolean).flatMap((name) => name.replace(/[«»"]/gu, ' ').split(/[^\p{L}]+/u))
        .filter((word) => word.length >= 2 && word.length < 5 && !legalWord.test(word)).map((word) => word.toLowerCase()));
    for (let changed = true; changed && short.size;) {
        const next = result.replace(/(\p{L}+)([\s\-‐‑–—]+)(?=\[КОНТРАГЕНТ\])|(?<=\[КОНТРАГЕНТ\])([\s\-‐‑–—]+)(\p{L}+)/gu, (match, before, gap, gapAfter, after) =>
            before !== undefined ? (short.has(before.toLowerCase()) ? `[КОНТРАГЕНТ]${gap}` : match)
                : (short.has(after.toLowerCase()) ? `${gapAfter}[КОНТРАГЕНТ]` : match));
        changed = next !== result;
        result = next;
    }
    for (const [label, pattern] of rules) result = result.replace(pattern, label);
    // "[КОНТРАГЕНТ] [КОНТРАГЕНТ]" from a two-word name reads as one.
    result = result.replace(/(\[КОНТРАГЕНТ\])(?:[\s\-‐‑–—]+\[КОНТРАГЕНТ\])+/gu, '$1');
    return { text: result, masked: result.match(/\[(?:СЧЁТ|EMAIL|ТЕЛЕФОН|КОНТРАГЕНТ|УНП|ДОКУМЕНТ|СУММА|ЧИСЛО)\]/gu)?.length ?? 0 };
}
