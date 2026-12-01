import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import nacl from 'tweetnacl';

// No biometrics by regulation: the signing key is locked with a 6-digit PIN, like a digital-signature token.
// The Ed25519 seed is stored only encrypted with a key derived from that PIN, in the keychain of this device.
const vaultKey = 'finpilot.signing-vault';
const attemptsKey = 'finpilot.signing-attempts';
const storeOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const maxAttempts = 5;
const kdfRounds = 10_000;

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
const utf8 = (text) => new TextEncoder().encode(text);

export const deviceName = Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'Браузер';
export const pinPattern = /^\d{6}$/;

// The browser preview has no keychain, so there payments are confirmed by SMS only.
export const canSign = () => Platform.OS !== 'web';

// Slows down guessing a stolen vault: every PIN try costs thousands of SHA-512 rounds.
function pinKey(pin, salt) {
    let digest = nacl.hash(new Uint8Array([...salt, ...utf8(pin)]));
    for (let round = 0; round < kdfRounds; round += 1) digest = nacl.hash(digest);
    return digest.subarray(0, nacl.secretbox.keyLength);
}

async function readVault() {
    const stored = await SecureStore.getItemAsync(vaultKey, storeOptions);
    return stored ? JSON.parse(stored) : null;
}

export async function deviceIdentity() {
    const vault = await readVault();
    return vault ? { deviceId: vault.deviceId, publicKey: vault.publicKey } : null;
}

export async function createKey(pin) {
    if (!pinPattern.test(pin)) throw new Error('PIN подписи — 6 цифр.');
    const seed = Crypto.getRandomBytes(32);
    const salt = Crypto.getRandomBytes(16);
    const nonce = Crypto.getRandomBytes(nacl.secretbox.nonceLength);
    const keys = nacl.sign.keyPair.fromSeed(seed);
    const vault = { deviceId: Crypto.randomUUID(), publicKey: toBase64(keys.publicKey), salt: toBase64(salt), nonce: toBase64(nonce),
        sealed: toBase64(nacl.secretbox(seed, nonce, pinKey(pin, salt))) };
    await SecureStore.setItemAsync(vaultKey, JSON.stringify(vault), storeOptions);
    await SecureStore.setItemAsync(attemptsKey, '0', storeOptions);
    return { deviceId: vault.deviceId, publicKey: vault.publicKey };
}

export async function removeKey() {
    await SecureStore.deleteItemAsync(vaultKey, storeOptions);
    await SecureStore.deleteItemAsync(attemptsKey, storeOptions);
}

// A wrong PIN cannot open the vault; after five misses the key is erased and the phone must be bound again by SMS.
export async function signText(text, pin) {
    const vault = await readVault();
    if (!vault) throw Object.assign(new Error('Ключ подписи не найден. Привяжите телефон заново.'), { code: 'no_key' });
    const seed = nacl.secretbox.open(fromBase64(vault.sealed), fromBase64(vault.nonce), pinKey(pin, fromBase64(vault.salt)));
    if (!seed) {
        const attempts = Number(await SecureStore.getItemAsync(attemptsKey, storeOptions) ?? 0) + 1;
        if (attempts >= maxAttempts) {
            await removeKey();
            throw Object.assign(new Error('PIN введён неверно 5 раз. Ключ подписи удалён, привяжите телефон заново по SMS.'), { code: 'no_key' });
        }
        await SecureStore.setItemAsync(attemptsKey, String(attempts), storeOptions);
        throw new Error(`Неверный PIN подписи. Осталось попыток: ${maxAttempts - attempts}.`);
    }
    await SecureStore.setItemAsync(attemptsKey, '0', storeOptions);
    const { secretKey } = nacl.sign.keyPair.fromSeed(seed);
    return { deviceId: vault.deviceId, signature: toBase64(nacl.sign.detached(utf8(text), secretKey)) };
}
