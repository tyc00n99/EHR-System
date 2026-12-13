import * as Crypto from "expo-crypto";
import * as SecureStore from "expo-secure-store";
import type { Profile } from "./types";

/**
 * Everything that proves who the caregiver is lives in the phone's keychain / keystore, never in
 * AsyncStorage: the shift token, the Face ID unlock secret (released only after Face ID or Touch
 * ID), the profile, and the key that encrypts the offline queue. All of it stays on this device
 * and is not restored to another phone from a backup.
 */

const DEVICE_ONLY: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
const BIOMETRIC: SecureStore.SecureStoreOptions = {
  ...DEVICE_ONLY,
  requireAuthentication: true,
  authenticationPrompt: "Unlock your shift",
};

const K = {
  token: "evvora.token",
  expires: "evvora.expiresAt",
  profile: "evvora.profile",
  unlock: "evvora.unlock",
  queueKey: "evvora.queueKey",
} as const;

export interface StoredSession { token: string; expiresAt: string; profile: Profile }

export async function saveSession(s: StoredSession & { unlockSecret: string }): Promise<{ faceId: boolean }> {
  await SecureStore.setItemAsync(K.token, s.token, DEVICE_ONLY);
  await SecureStore.setItemAsync(K.expires, s.expiresAt, DEVICE_ONLY);
  await SecureStore.setItemAsync(K.profile, JSON.stringify(s.profile), DEVICE_ONLY);
  // Without enrolled biometrics the keychain refuses a biometric item; the caregiver then
  // re-enters the password after an idle lock instead.
  try {
    if (SecureStore.canUseBiometricAuthentication()) {
      await SecureStore.setItemAsync(K.unlock, s.unlockSecret, BIOMETRIC);
      await markFaceIdUnlock(true);
      return { faceId: true };
    }
  } catch {
    /* fall through */
  }
  await SecureStore.deleteItemAsync(K.unlock).catch(() => {});
  await markFaceIdUnlock(false);
  return { faceId: false };
}

export async function loadSession(): Promise<StoredSession | null> {
  const [token, expiresAt, profile] = await Promise.all([
    SecureStore.getItemAsync(K.token, DEVICE_ONLY),
    SecureStore.getItemAsync(K.expires, DEVICE_ONLY),
    SecureStore.getItemAsync(K.profile, DEVICE_ONLY),
  ]);
  if (!token || !expiresAt || !profile) return null;
  if (new Date(expiresAt).getTime() <= Date.now()) {
    await clearSession();
    return null;
  }
  try {
    return { token, expiresAt, profile: JSON.parse(profile) as Profile };
  } catch {
    return null;
  }
}

/** Shows the Face ID / Touch ID prompt. Null when it was cancelled, failed, or there is no secret. */
export async function readUnlockSecret(): Promise<string | null> {
  try {
    return await SecureStore.getItemAsync(K.unlock, BIOMETRIC);
  } catch {
    return null;
  }
}

export async function hasFaceIdUnlock(): Promise<boolean> {
  // Reading the item would prompt; the non-biometric marker below says whether one was saved.
  return (await SecureStore.getItemAsync(`${K.unlock}.set`, DEVICE_ONLY)) === "1";
}

export async function markFaceIdUnlock(on: boolean): Promise<void> {
  if (on) await SecureStore.setItemAsync(`${K.unlock}.set`, "1", DEVICE_ONLY);
  else await SecureStore.deleteItemAsync(`${K.unlock}.set`).catch(() => {});
}

export async function clearSession(): Promise<void> {
  await Promise.all([K.token, K.expires, K.profile, K.unlock, `${K.unlock}.set`].map((k) => SecureStore.deleteItemAsync(k).catch(() => {})));
}

/** The offline queue's encryption key: random, made once per install, never leaves the keychain. */
export async function queueKey(): Promise<string> {
  const have = await SecureStore.getItemAsync(K.queueKey, DEVICE_ONLY);
  if (have) return have;
  const bytes = Crypto.getRandomBytes(32);
  const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  await SecureStore.setItemAsync(K.queueKey, key, DEVICE_ONLY);
  return key;
}
