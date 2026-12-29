
function defaultRandomHex(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  const cryptoApi =
    typeof globalThis !== 'undefined'
      ? (globalThis as { crypto?: { getRandomValues?: (arr: Uint8Array) => Uint8Array } }).crypto
      : undefined;

  if (cryptoApi && typeof cryptoApi.getRandomValues === 'function') {
    cryptoApi.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }

  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex.slice(0, length);
}

export function generateEphemeralClientId(
  platformOs: string = 'app',
  randomHex: (length: number) => string = defaultRandomHex
): string {
  const safePlatform = platformOs.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 10) || 'app';
  const suffix = randomHex(12);
  return `App_Mobile_${safePlatform}_${suffix}`;
}

export class ConnectionSessionGuard {
  private currentGen = 0;

  getCurrent(): number {
    return this.currentGen;
  }

  nextSession(): number {
    this.currentGen += 1;
    return this.currentGen;
  }

  invalidate(): number {
    this.currentGen += 1;
    return this.currentGen;
  }

  isCurrent(gen: number): boolean {
    return gen > 0 && gen === this.currentGen;
  }
}
