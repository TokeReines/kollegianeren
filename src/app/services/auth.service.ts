import {Injectable, computed, signal} from '@angular/core';
import {toSignal} from '@angular/core/rxjs-interop';
import {Observable, Subject, catchError, combineLatest, filter, from, map, of, shareReplay, distinctUntilChanged, switchMap} from 'rxjs';
import {
  EmailAuthProvider, User, createUserWithEmailAndPassword, deleteUser, onAuthStateChanged, reauthenticateWithCredential,
  sendPasswordResetEmail, signInWithEmailAndPassword, signOut, verifyBeforeUpdateEmail,
} from 'firebase/auth';
import {Timestamp, deleteField, doc, setDoc} from 'firebase/firestore';
import {getDoc, onSnapshot} from '../read-meter';
import {auth, db, watchDoc} from '../firebase';
import {ScreenLock, hashLockCode, lockWait, lockedFor, newLockId, newSalt, parseLock} from '../interfaces/lock';

export type Role = 'owner' | 'treasurer' | 'tablet';

export interface Membership {
  uid: string;
  kitchenId: string;
  role: Role;
}

const CACHE_KEY = 'kollegianeren.membership';
// The lock on this device, if it is locked to buying (see lock()).
const LOCK_KEY = 'kollegianeren.locked';

@Injectable({providedIn: 'root'})
export class AuthService {
  // Emits the signed-in user, or null, once Firebase has restored the session.
  readonly user$: Observable<User | null> = new Observable<User | null>(subscriber => onAuthStateChanged(auth, subscriber))
    .pipe(shareReplay({bufferSize: 1, refCount: false}));

  // Which kitchen the login belongs to, and as what. Logins that joined with an invite have a
  // memberships/{uid} document; the original login of every kitchen has none and owns the kitchen
  // whose id is its uid. Cached on the device so a tablet restarted offline still finds its kitchen.
  readonly membership$: Observable<Membership | null> = this.user$.pipe(
    switchMap(user => user ? watchMembership(user.uid) : of(null)),
    distinctUntilChanged((a, b) => a?.uid === b?.uid && a?.kitchenId === b?.kitchenId && a?.role === b?.role),
    shareReplay({bufferSize: 1, refCount: false}),
  );
  // The signed-in kitchen's id. Waits for sign-in, because auth state arrives asynchronously.
  readonly kitchenId$: Observable<string> = this.membership$.pipe(
    filter((m): m is Membership => !!m), map(m => m.kitchenId), distinctUntilChanged(), shareReplay(1));
  // The membership once the login's kitchen exists, null for a login that has none (the maker's
  // own): Kollegiet, notifications and the other kitchen listeners only start for a kitchen. The
  // kitchen document is already watched for its name, so this costs no extra read.
  readonly kitchen$: Observable<Membership | null> = this.membership$.pipe(
    switchMap(m => m ? watchDoc(doc(db, 'kitchens', m.kitchenId)).pipe(map(k => k ? m : null), catchError(() => of(m))) : of(null)),
    distinctUntilChanged(),
    shareReplay({bufferSize: 1, refCount: false}),
  );
  readonly hasKitchen = toSignal(this.kitchen$.pipe(map(m => !!m)), {initialValue: false});
  // The maker: users with an admins/{uid} document, which only the Firebase console can create.
  readonly isAdmin$: Observable<boolean> = this.user$.pipe(
    switchMap(user => user ? from(getDoc(doc(db, 'admins', user.uid)).then(d => d.exists(), () => false)) : of(false)),
    shareReplay(1),
  );
  // Who may look at Kollegiet and Aktuelt: a kitchen, or the maker (who has none). For the shared
  // listeners; the kitchen's own ones (seen, standing) use kitchen$.
  readonly viewer$: Observable<Membership | null> = combineLatest([this.membership$, this.kitchen$, this.isAdmin$]).pipe(
    map(([m, kitchen, admin]) => kitchen ?? (admin ? m : null)),
    distinctUntilChanged(),
    shareReplay({bufferSize: 1, refCount: false}),
  );
  readonly role$: Observable<Role> = this.membership$.pipe(
    filter((m): m is Membership => !!m), map(m => m.role), distinctUntilChanged(), shareReplay(1));

  readonly user = toSignal(this.user$, {initialValue: null});
  readonly membership = toSignal(this.membership$, {initialValue: null});
  readonly role = computed(() => this.membership()?.role ?? null);

  // "Lås til køb": an owner's or treasurer's login on a screen everyone uses, at a party say, acts as
  // a tablet login until the code chosen when locking is typed (interfaces/lock.ts). Kept on the
  // device, so a reload does not open it. It guards the app's screens only; the rules still let the
  // login do what it may, which is why a shared screen is best given a tablet login of its own.
  private readonly screenLock = signal(parseLock(readStored(LOCK_KEY)));
  readonly locked = computed(() => lockedFor(this.screenLock(), this.user()?.uid));
  // For the guards: once Firebase has restored the session, so a reload straight onto a page is
  // stopped too.
  readonly locked$: Observable<boolean> = this.user$.pipe(map(user => lockedFor(this.screenLock(), user?.uid)));
  // Locked in another tab or window of the app on this device (the shell leaves any other page then).
  readonly lockedElsewhere$ = new Subject<void>();

  constructor() {
    // The lock is kept in localStorage, which every tab and window of the app on the device shares
    // (a browser tab and the installed app, say). Locking or opening it in one does the same in the
    // others, which would otherwise stay as they were until reloaded.
    globalThis.addEventListener?.('storage', e => {
      if (e.key !== LOCK_KEY && e.key !== null) {
        return;
      }
      const was = this.locked();
      this.screenLock.set(parseLock(readStored(LOCK_KEY)));
      if (!was && this.locked()) {
        this.lockedElsewhere$.next();
      }
    });
  }

  // Owners and treasurers manage products, residents, accounts and logins; tablets only buy. Only
  // in a kitchen that exists: the maker, or a login whose invite failed, has none to manage.
  readonly canManage = computed(() => this.hasKitchen() && !!this.role() && this.role() !== 'tablet' && !this.locked());

  // The signed-in kitchen's id right now, for writes triggered by the user.
  get currentKitchenId(): string {
    const m = this.membership();
    if (!m) {
      throw new Error('Not signed in');
    }
    return m.kitchenId;
  }

  emailSignup(email: string, password: string) {
    return createUserWithEmailAndPassword(auth, email, password);
  }

  // Removes the login just made when its invite could not be used, so no login is left without a
  // kitchen and the email can be used again.
  async undoSignup() {
    const user = auth.currentUser;
    if (user) {
      await deleteUser(user).catch(() => signOut(auth));
    }
  }

  emailLogin(email: string, password: string) {
    return signInWithEmailAndPassword(auth, email, password);
  }

  sendResetEmail(email: string) {
    return sendPasswordResetEmail(auth, email);
  }

  // Hands the login over to someone else, e.g. when the owner moves out: Firebase mails a link
  // to the new address and switches the login's email once it is opened. Kitchen, role and data
  // stay; the successor sets a new password with "forgot password". Needs the current password.
  async handOver(password: string, newEmail: string) {
    const user = auth.currentUser;
    if (!user?.email) {
      throw new Error('Not signed in');
    }
    await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email, password));
    await verifyBeforeUpdateEmail(user, newEmail);
  }

  async lock(code: string) {
    const uid = auth.currentUser?.uid;
    if (uid) {
      const salt = newSalt();
      const lock = {uid, salt, hash: await hashLockCode(code, salt), id: newLockId(), at: Date.now()};
      this.setLock(lock);
      void this.reportLock(lock, true);
    }
  }

  // The lock on this device, for the build report when the app starts (AppUpdateService): a lock
  // made before locks were reported is given an id now.
  lockReport(uid: string): {id: string, at: number} | null {
    const lock = this.screenLock();
    if (!lock || !lockedFor(lock, uid)) {
      return null;
    }
    const report = {id: lock.id ?? newLockId(), at: lock.at ?? Date.now()};
    if (!lock.id || !lock.at) {
      this.setLock({...lock, ...report});
    }
    return report;
  }

  // Tells the maker's Admin page that this screen is locked to buying, or no longer is: the lock's id
  // and when it was locked, in the login's appVersions document. Best effort: the lock itself is on
  // the device and works without it.
  private reportLock(lock: ScreenLock, locked: boolean): Promise<void> {
    const kitchenId = this.membership()?.kitchenId;
    if (!kitchenId || !lock.id || auth.currentUser?.uid !== lock.uid) {
      return Promise.resolve();
    }
    return setDoc(doc(db, 'kitchens', kitchenId, 'appVersions', lock.uid),
      {locks: {[lock.id]: locked ? Timestamp.fromMillis(lock.at ?? Date.now()) : deleteField()}}, {merge: true})
      .catch(() => undefined);
  }

  // Milliseconds to wait before the next try, after too many wrong codes.
  lockWait(now = Date.now()): number {
    const lock = this.screenLock();
    return lock ? lockWait(lock, now) : 0;
  }

  // Opens the lock if the code is right; counts a wrong one. Works offline.
  async unlock(code: string): Promise<boolean> {
    const lock = this.screenLock();
    if (!lock) {
      return true;
    }
    if (lockWait(lock) > 0) {
      return false;
    }
    if (await hashLockCode(code, lock.salt) === lock.hash) {
      this.setLock(null);
      void this.reportLock(lock, false);
      return true;
    }
    this.setLock({...lock, fails: (lock.fails ?? 0) + 1, failAt: Date.now()});
    return false;
  }

  private setLock(lock: ScreenLock | null) {
    writeStored(LOCK_KEY, lock && JSON.stringify(lock));
    this.screenLock.set(lock);
  }

  async logout() {
    // "Glemt koden?" logs out of a locked screen: say it is open before the login is gone, but do
    // not wait long for it (offline, say).
    const lock = this.screenLock();
    this.setLock(null);
    if (lock) {
      await Promise.race([this.reportLock(lock, false), new Promise(done => setTimeout(done, 3000))]);
    }
    try {
      localStorage.removeItem(CACHE_KEY);
    } catch {
      // Storage unavailable: nothing cached to clear.
    }
    await signOut(auth);
  }
}

function watchMembership(uid: string): Observable<Membership> {
  return new Observable<Membership>(subscriber => {
    const cached = readCache(uid);
    if (cached) {
      subscriber.next(cached);
    }
    return onSnapshot(doc(db, 'memberships', uid), {includeMetadataChanges: true}, snap => {
      // "No membership" from the offline cache is not an answer: wait for the server.
      if (!snap.exists() && snap.metadata.fromCache) {
        return;
      }
      const m: Membership = snap.exists()
        ? {uid, kitchenId: snap.get('kitchenId'), role: snap.get('role')}
        : {uid, kitchenId: uid, role: 'owner'};
      writeCache(m);
      subscriber.next(m);
    }, () => {
      if (!cached) {
        subscriber.next({uid, kitchenId: uid, role: 'owner'});
      }
    });
  });
}

function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null) {
  try {
    if (value === null) {
      localStorage.removeItem(key);
    } else {
      localStorage.setItem(key, value);
    }
  } catch {
    // Storage unavailable: the lock lasts until the page is reloaded.
  }
}

function readCache(uid: string): Membership | null {
  try {
    const m = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    return m && m.uid === uid ? m : null;
  } catch {
    return null;
  }
}

function writeCache(m: Membership) {
  try {
    localStorage.setItem(CACHE_KEY, JSON.stringify(m));
  } catch {
    // Storage unavailable: the membership is looked up again next time.
  }
}
