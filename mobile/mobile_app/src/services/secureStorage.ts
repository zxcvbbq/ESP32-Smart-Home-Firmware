import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

/** Stable SecureStore key refs persisted inside AsyncStorage configs (`authTokenRef`). */
export const SECURE_KEYS = {
  SERVER_API_TOKEN: 'sm_server_api_token',
  AUTH_PIN_CREDENTIAL: 'sm_auth_pin_credential',
  AUTH_LOCKOUT: 'sm_auth_lockout',
} as const;

export type SecureKey = (typeof SECURE_KEYS)[keyof typeof SECURE_KEYS];

export const LEGACY_SECURE_KEYS = {
  MQTT_PASSWORD: 'sm_mqtt_password',
} as const;

export type LegacySecureKey = (typeof LEGACY_SECURE_KEYS)[keyof typeof LEGACY_SECURE_KEYS];

const SECURE_KEY_SET: ReadonlySet<string> = new Set<string>(Object.values(SECURE_KEYS));
const LEGACY_SECURE_KEY_SET: ReadonlySet<string> = new Set<string>(
  Object.values(LEGACY_SECURE_KEYS)
);

export function isSecureKey(value: unknown): value is SecureKey {
  return typeof value === 'string' && SECURE_KEY_SET.has(value);
}

export function isLegacySecureKey(value: unknown): value is LegacySecureKey {
  return typeof value === 'string' && LEGACY_SECURE_KEY_SET.has(value);
}

const KEYCHAIN_OPTS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

let webFallbackWarned = false;

function isWebPlatform(): boolean {
  return Platform.OS === 'web';
}

function warnWebFallbackOnce(): void {
  if (webFallbackWarned) return;
  webFallbackWarned = true;
  // SECURITY: localStorage is plaintext & script-readable — demo builds only.
  console.warn(
    '[SecureStorage] expo-secure-store is unavailable on web — falling back to ' +
      'window.localStorage (DEMO-ONLY, NOT encrypted). Do not use real credentials here.'
  );
}

function getWebStorage(): Storage | null {
  if (typeof window !== 'undefined' && window.localStorage) {
    return window.localStorage;
  }
  return null;
}

export async function secureGetItem(key: SecureKey): Promise<string | null> {
  if (isWebPlatform()) {
    warnWebFallbackOnce();
    return getWebStorage()?.getItem(key) ?? null;
  }
  return SecureStore.getItemAsync(key, KEYCHAIN_OPTS);
}

export async function secureSetItem(key: SecureKey, value: string): Promise<void> {
  if (isWebPlatform()) {
    warnWebFallbackOnce();
    getWebStorage()?.setItem(key, value);
    return;
  }
  await SecureStore.setItemAsync(key, value, KEYCHAIN_OPTS);
}

export async function secureDeleteItem(key: SecureKey): Promise<void> {
  if (isWebPlatform()) {
    warnWebFallbackOnce();
    getWebStorage()?.removeItem(key);
    return;
  }
  await SecureStore.deleteItemAsync(key, KEYCHAIN_OPTS);
}

export async function secureDeleteLegacyItem(key: LegacySecureKey): Promise<void> {
  try {
    if (isWebPlatform()) {
      warnWebFallbackOnce();
      getWebStorage()?.removeItem(key);
      return;
    }
    await SecureStore.deleteItemAsync(key, KEYCHAIN_OPTS);
  } catch {
    // Best-effort cleanup only.
  }
}
