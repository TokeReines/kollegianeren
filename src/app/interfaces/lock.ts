// "Lås til køb": a screen signed in as the owner or treasurer, locked so it acts as a tablet login
// until the code chosen when locking is typed (AuthService.lock). The code is the lock's own, say
// 1234 for the evening, and has nothing to do with the login's password. Kept on the device only,
// as a salted hash.
export interface ScreenLock {
  uid: string;
  salt: string;
  hash: string;
  // Wrong codes in a row, and when the last one was typed: after LOCK_TRIES, a wait.
  fails?: number;
  failAt?: number;
  // This lock, and when it was locked, for the maker's Admin page (AuthService.reportLock). Absent
  // on a lock made before that page showed locks: given one when the app next starts.
  id?: string;
  at?: number;
}

export const LOCK_CODE = /^\d{4,8}$/;
export const LOCK_TRIES = 3;
export const LOCK_WAIT_MS = 30e3;

export function parseLock(raw: string | null): ScreenLock | null {
  try {
    const lock = JSON.parse(raw ?? 'null');
    return lock && typeof lock.uid === 'string' && typeof lock.salt === 'string' && typeof lock.hash === 'string' ? lock : null;
  } catch {
    return null;
  }
}

// Whether the device is locked for the signed-in login: the lock belongs to the login that set it.
export function lockedFor(lock: ScreenLock | null, uid: string | null | undefined): boolean {
  return !!lock && !!uid && lock.uid === uid;
}

// How long before another code may be tried: none for the first LOCK_TRIES, then LOCK_WAIT_MS
// after each wrong one, so 1234-style codes cannot just be run through.
export function lockWait(lock: Pick<ScreenLock, 'fails' | 'failAt'>, now = Date.now()): number {
  return (lock.fails ?? 0) >= LOCK_TRIES ? Math.max(0, (lock.failAt ?? 0) + LOCK_WAIT_MS - now) : 0;
}

export async function hashLockCode(code: string, salt: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${salt}:${code}`));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

// A lock's id: letters and digits only, as it is a key in a map.
export function newLockId(): string {
  return newSalt().slice(0, 12);
}

export function newSalt(): string {
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}
