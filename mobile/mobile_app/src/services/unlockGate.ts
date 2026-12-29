import * as ExpoCrypto from 'expo-crypto';

// ---------------------------------------------------------------------------
// Lockout state machine
// ---------------------------------------------------------------------------

export interface UnlockAttemptState {
  /** Consecutive failed PIN verifications since the last success. */
  failures: number;
  /** Epoch ms until which attempts are refused; 0 = never locked. */
  lockedUntilMs: number;
}

/** Lockout starts at the 5th consecutive failure (2^0 × 30 s). */
export const LOCKOUT_START_FAILURES = 5;
/** Base lockout duration: 30 000 ms. */
export const LOCKOUT_BASE_MS = 30_000;
export const LOCKOUT_MAX_EXPONENT = 16;

export function createInitialUnlockState(): UnlockAttemptState {
  return { failures: 0, lockedUntilMs: 0 };
}

export function lockoutDurationForFailures(failures: number): number {
  if (!Number.isFinite(failures) || failures < LOCKOUT_START_FAILURES) return 0;
  const exponent = Math.min(Math.floor(failures) - LOCKOUT_START_FAILURES, LOCKOUT_MAX_EXPONENT);
  return LOCKOUT_BASE_MS * 2 ** exponent;
}

/** True when a new attempt may be evaluated at `nowMs`. Fails closed on non-finite clocks. */
export function canAttempt(state: UnlockAttemptState, nowMs: number): boolean {
  if (!Number.isFinite(nowMs)) return false;
  return nowMs >= state.lockedUntilMs;
}

/** Milliseconds remaining in the current lockout window (0 when attemptable). */
export function remainingLockoutMs(state: UnlockAttemptState, nowMs: number): number {
  if (!Number.isFinite(nowMs)) return Number.MAX_SAFE_INTEGER;
  return Math.max(0, state.lockedUntilMs - nowMs);
}

function clampLockedUntil(nowMs: number, durationMs: number): number {
  const raw = nowMs + durationMs;
  if (!Number.isFinite(raw) || raw > Number.MAX_SAFE_INTEGER) {
    return Number.MAX_SAFE_INTEGER;
  }
  return raw;
}

export function recordFailure(state: UnlockAttemptState, nowMs: number): UnlockAttemptState {
  const failures = Math.min(Number.MAX_SAFE_INTEGER, Math.floor(state.failures) + 1);
  const duration = lockoutDurationForFailures(failures);
  const lockedUntilMs = duration > 0 ? clampLockedUntil(nowMs, duration) : state.lockedUntilMs;
  return { failures, lockedUntilMs };
}

/** Successful verification: full reset of the brute-force counter. */
export function recordSuccess(): UnlockAttemptState {
  return createInitialUnlockState();
}

// ---------------------------------------------------------------------------
// Salted + stretched PIN hashing (Phase G M2)
// ---------------------------------------------------------------------------

/** Versioned domain separator for PIN digests (v2 = iterated/stretching scheme). */
export const PIN_HASH_INPUT_PREFIX = 'sm-auth-v2';

export const PIN_KDF_ITERATIONS = 1000;

/** Hex SHA-256 digest function. Injectable so host tests avoid the native bridge. */
export type DigestFn = (input: string) => string;

/** Runtime default digest backed by expo-crypto (SHA-256 → lowercase hex). */
export async function sha256Hex(input: string): Promise<string> {
  return ExpoCrypto.digestStringAsync(ExpoCrypto.CryptoDigestAlgorithm.SHA256, input, {
    encoding: ExpoCrypto.CryptoEncoding.HEX,
  });
}

/** Salt bytes → lowercase zero-padded hex (stored form in SecureStore). */
export function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (const byte of bytes) {
    out += byte.toString(16).padStart(2, '0');
  }
  return out;
}

/** Random salt for PIN enrolment, hex-encoded (default 16 bytes of entropy). */
export async function generateSaltHex(byteLength = 16): Promise<string> {
  const bytes = await ExpoCrypto.getRandomBytesAsync(byteLength);
  return bytesToHex(bytes);
}

export function hashPin(
  pin: string,
  salt: string,
  digest: DigestFn,
  iterations: number = PIN_KDF_ITERATIONS
): string {
  let acc = digest(`${PIN_HASH_INPUT_PREFIX}:${salt}:${pin}`);
  for (let i = 1; i < iterations; i++) {
    acc = digest(acc);
  }
  return acc;
}

/** Runtime path of `hashPin` using the async expo-crypto digest (stretched). */
export async function hashPinAsync(pin: string, salt: string): Promise<string> {
  let acc = await sha256Hex(`${PIN_HASH_INPUT_PREFIX}:${salt}:${pin}`);
  for (let i = 1; i < PIN_KDF_ITERATIONS; i++) {
    acc = await sha256Hex(acc);
  }
  return acc;
}

export function constantTimeEqual(a: string, b: string): boolean {
  const len = Math.max(a.length, b.length);
  let diff = a.length ^ b.length;
  for (let i = 0; i < len; i++) {
    diff |= (a.charCodeAt(i) | 0) ^ (b.charCodeAt(i) | 0);
  }
  return diff === 0;
}

/** Verifies a candidate PIN against a stored hash using the injected digest. */
export function verifyPinHash(
  pin: string,
  salt: string,
  expectedHash: string,
  digest: DigestFn
): boolean {
  return constantTimeEqual(hashPin(pin, salt, digest), expectedHash);
}

/** Verifies a candidate PIN against a stored hash using expo-crypto (runtime path). */
export async function verifyPinHashAsync(
  pin: string,
  salt: string,
  expectedHash: string
): Promise<boolean> {
  return constantTimeEqual(await hashPinAsync(pin, salt), expectedHash);
}

// ---------------------------------------------------------------------------
// Persistence envelopes (Phase G H1 + L2)
// ---------------------------------------------------------------------------

/** Storage version for the persisted lockout record. */
export const UNLOCK_STATE_STORAGE_VERSION = 1;
/** Storage version for the atomic PIN credential envelope. */
export const PIN_CREDENTIAL_VERSION = 1;

const MAX_LOCKOUT_JSON_LENGTH = 256;
const MAX_CREDENTIAL_JSON_LENGTH = 512;

export function serializeUnlockState(state: UnlockAttemptState): string {
  return JSON.stringify({
    version: UNLOCK_STATE_STORAGE_VERSION,
    failures: state.failures,
    lockedUntilMs: state.lockedUntilMs,
  });
}

export function parseUnlockState(raw: string | null | undefined): UnlockAttemptState | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_LOCKOUT_JSON_LENGTH) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== UNLOCK_STATE_STORAGE_VERSION) return null;
    const { failures, lockedUntilMs } = record;
    if (typeof failures !== 'number' || !Number.isFinite(failures)) return null;
    if (!Number.isInteger(failures) || failures < 0) return null;
    if (typeof lockedUntilMs !== 'number' || !Number.isFinite(lockedUntilMs)) return null;
    if (lockedUntilMs < 0) return null;
    return {
      failures: Math.min(failures, Number.MAX_SAFE_INTEGER),
      lockedUntilMs,
    };
  } catch {
    return null;
  }
}

/** The PIN credential halves that must ALWAYS travel together (Phase G L2). */
export interface PinCredential {
  salt: string;
  hash: string;
}

/** Serializes `{ version, salt, hash }` — the single atomic SecureStore item. */
export function serializePinCredential(credential: PinCredential): string {
  return JSON.stringify({
    version: PIN_CREDENTIAL_VERSION,
    salt: credential.salt,
    hash: credential.hash,
  });
}

const SALT_HEX_PATTERN = /^[0-9a-f]{8,128}$/;
const HASH_HEX_PATTERN = /^[0-9a-f]{64}$/;

export function parsePinCredential(raw: string | null | undefined): PinCredential | null {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_CREDENTIAL_JSON_LENGTH) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    const record = parsed as Record<string, unknown>;
    if (record.version !== PIN_CREDENTIAL_VERSION) return null;
    const { salt, hash } = record;
    if (typeof salt !== 'string' || !SALT_HEX_PATTERN.test(salt)) return null;
    if (typeof hash !== 'string' || !HASH_HEX_PATTERN.test(hash)) return null;
    return { salt, hash };
  } catch {
    return null;
  }
}
