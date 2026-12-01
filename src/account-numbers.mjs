import { createHash } from 'node:crypto';

// Account numbers in the Belarusian IBAN layout: BY, two check digits, a four-letter bank code,
// the 3012 balance account of a business current account and sixteen digits.
// FINP is the demo bank itself, DEMO stands for other banks; neither is a real bank code.
export const ownBank = 'FINP';
export const otherBank = 'DEMO';

function remainder(text) {
    const digits = text.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
    let rest = 0;
    for (let index = 0; index < digits.length; index += 7) rest = Number(`${rest}${digits.slice(index, index + 7)}`) % 97;
    return rest;
}

// The same seed always gives the same number, so a database rebuilt from the fixture keeps its numbers.
export function makeNumber(bank, seed) {
    const serial = BigInt(`0x${createHash('sha256').update(seed).digest('hex')}`).toString().slice(0, 16);
    const bban = `${bank}3012${serial}`;
    return `BY${String(98 - remainder(`${bban}BY00`)).padStart(2, '0')}${bban}`;
}

// Accepts a number typed with spaces or in lower case; returns null if the layout or the check digits are wrong.
export function normalizeNumber(text) {
    const number = String(text ?? '').replace(/\s+/g, '').toUpperCase();
    if (!/^BY\d{2}[A-Z0-9]{4}\d{4}[A-Z0-9]{16}$/.test(number)) return null;
    return remainder(`${number.slice(4)}${number.slice(0, 4)}`) === 1 ? number : null;
}
