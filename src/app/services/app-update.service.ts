import {Injectable, inject, signal} from '@angular/core';
import {SwUpdate} from '@angular/service-worker';
import {Timestamp, doc, serverTimestamp, setDoc} from 'firebase/firestore';
import {filter} from 'rxjs';
import {db} from '../firebase';

// Kitchen tablets stay open for weeks. Look for a new version every few hours, and whenever the
// screen wakes up (sleeping tablets pause timers), and switch to it once nobody has touched the
// screen for a while, so nobody loses a half-made purchase. The service worker does the looking.
// Where it does not run (private browsing, some kiosk browsers, or it never took over), the app fetches
// index.html itself and compares the build named there with its own: one small hosting request,
// no database reads. Ny6's tablet sold on a September build for three months that way.
const CHECK_EVERY_MS = 4 * 3600e3;
const CHECK_ON_WAKE_AFTER_MS = 10 * 60e3;
const IDLE_BEFORE_RELOAD_MS = 2 * 60e3;

// The build a script tag or a whole index.html names: the main bundle's content hash, e.g.
// "PJ72EFS3" from main-PJ72EFS3.js. Null without one, as under ng serve. The 2019 build names its
// bundle main.<hash>.js, so a rollback to it reaches tablets without a service worker too.
export function buildIn(text: string): string | null {
  return /main[-.]([\w-]+)\.js/.exec(text)?.[1] ?? null;
}

// The running build.
export function runningBuild(): string | null {
  return buildIn(document.querySelector<HTMLScriptElement>('script[src*="main-"]')?.getAttribute('src') ?? '');
}

@Injectable({providedIn: 'root'})
export class AppUpdateService {
  private readonly sw = inject(SwUpdate);
  readonly online = signal(navigator.onLine);
  private lastTouch = Date.now();
  private lastCheck = Date.now();
  private started = false;
  private reported = '';
  private reloading = false;

  // Called once from the app root, so the login page updates too.
  start() {
    if (this.started) {
      return;
    }
    this.started = true;
    for (const e of ['online', 'offline']) {
      window.addEventListener(e, () => this.online.set(navigator.onLine));
    }
    for (const e of ['pointerdown', 'keydown']) {
      window.addEventListener(e, () => this.lastTouch = Date.now(), {passive: true});
    }
    if (!this.sw.isEnabled && !runningBuild()) {
      return;
    }
    setInterval(() => this.check(), CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - this.lastCheck > CHECK_ON_WAKE_AFTER_MS) {
        this.check();
      }
    });
    if (this.sw.isEnabled) {
      this.sw.versionUpdates.pipe(filter(e => e.type === 'VERSION_READY')).subscribe(() => this.reloadWhenIdle());
      this.sw.unrecoverable.subscribe(() => document.location.reload());
    }
  }

  // Tells the maker's Admin page which build this login runs: one small write per app start. A
  // screen locked to buying says so again in the same write, in case its own report was lost.
  reportVersion(kitchenId: string, uid: string, lock: {id: string, at: number} | null) {
    const build = runningBuild();
    const key = `${kitchenId}/${uid}/${build}`;
    if (!build || key === this.reported) {
      return;
    }
    this.reported = key;
    setDoc(doc(db, 'kitchens', kitchenId, 'appVersions', uid),
      {build, loadedAt: serverTimestamp(), ...(lock && {locks: {[lock.id]: Timestamp.fromMillis(lock.at)}})}, {merge: true})
      .catch(() => undefined);
  }

  private check() {
    this.lastCheck = Date.now();
    // A worker that never took over the page (blocked, or its files failed) cannot update it either.
    if (this.sw.isEnabled && navigator.serviceWorker?.controller) {
      this.sw.checkForUpdate().catch(() => undefined);
    } else {
      this.checkWithoutWorker().catch(() => undefined);
    }
  }

  private async checkWithoutWorker() {
    const res = await fetch('/index.html', {cache: 'no-store'});
    const live = res.ok ? buildIn(await res.text()) : null;
    if (live && live !== runningBuild()) {
      this.reloadWhenIdle();
    }
  }

  private reloadWhenIdle() {
    if (this.reloading) {
      return;
    }
    this.reloading = true;
    const timer = setInterval(() => {
      if (Date.now() - this.lastTouch > IDLE_BEFORE_RELOAD_MS) {
        clearInterval(timer);
        document.location.reload();
      }
    }, 15e3);
  }
}
