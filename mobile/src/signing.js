import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import nacl from 'tweetnacl';

// The private key never leaves the phone: only its Ed25519 seed is kept, in the system keychain, for this device only.
const seedKey = 'finpilot.signing-seed';
const deviceKey = 'finpilot.device-id';
const storeOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };

const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromBase64 = (text) => Uint8Array.from(atob(text), (character) => character.charCodeAt(0));

export const deviceName = Platform.OS === 'ios' ? 'iPhone' : Platform.OS === 'android' ? 'Android' : 'Браузер';

// Web has no keychain or biometrics, so the browser preview confirms payments by SMS only.
export async function canSign() {
    if (Platform.OS === 'web') return false;
    try {
        return await LocalAuthentication.hasHardwareAsync() && await LocalAuthentication.isEnrolledAsync();
    } catch {
        return false;
    }
}

async function identity() {
    let deviceId = await SecureStore.getItemAsync(deviceKey, storeOptions);
    let seed = await SecureStore.getItemAsync(seedKey, storeOptions);
    if (!deviceId || !seed) {
        deviceId = Crypto.randomUUID();
        seed = toBase64(Crypto.getRandomBytes(32));
        await SecureStore.setItemAsync(seedKey, seed, storeOptions);
        await SecureStore.setItemAsync(deviceKey, deviceId, storeOptions);
    }
    const keys = nacl.sign.keyPair.fromSeed(fromBase64(seed));
    return { deviceId, publicKey: toBase64(keys.publicKey), secretKey: keys.secretKey };
}

export async function deviceIdentity() {
    const { deviceId, publicKey } = await identity();
    return { deviceId, publicKey };
}

// Face ID, fingerprint or the phone passcode unlocks the key; in Expo Go on iOS the system falls back to the passcode.
export async function signText(text) {
    const result = await LocalAuthentication.authenticateAsync({ promptMessage: 'Подпись платежа', cancelLabel: 'Отмена' });
    if (!result.success) throw new Error(result.error === 'user_cancel' || result.error === 'system_cancel' ? 'Подпись отменена.' : 'Не удалось подтвердить личность.');
    const { deviceId, secretKey } = await identity();
    return { deviceId, signature: toBase64(nacl.sign.detached(new TextEncoder().encode(text), secretKey)) };
}
