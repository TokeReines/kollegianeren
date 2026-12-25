import {TestBed} from '@angular/core/testing';
import {SwUpdate} from '@angular/service-worker';
import {NEVER} from 'rxjs';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {AppUpdateService, buildIn} from './services/app-update.service';

describe('buildIn', () => {
  it('reads the build from a script tag or a whole index.html', () => {
    expect(buildIn('main-PJ72EFS3.js')).toBe('PJ72EFS3');
    expect(buildIn('<html><script src="main-6ZB2LBHF.js" type="module"></script></html>')).toBe('6ZB2LBHF');
    expect(buildIn('<script src="main.8932ac1f0d2e.js"></script>')).toBe('8932ac1f0d2e');
    expect(buildIn('<script src="main.js"></script>')).toBeNull();
    expect(buildIn('')).toBeNull();
  });
});

describe('AppUpdateService without a service worker', () => {
  let script: HTMLScriptElement;
  let fetchMock: ReturnType<typeof vi.fn>;

  const service = (isEnabled = false) => {
    TestBed.configureTestingModule({
      providers: [{provide: SwUpdate, useValue: {isEnabled, versionUpdates: NEVER, unrecoverable: NEVER, checkForUpdate: vi.fn().mockResolvedValue(false)}}],
    });
    return TestBed.inject(AppUpdateService) as unknown as {check(): void, reloadWhenIdle(): void};
  };
  // The test browser has no service workers; give it one, controlling the page or not.
  const worker = (controller: object | null) =>
    Object.defineProperty(navigator, 'serviceWorker', {configurable: true, value: {controller}});
  const page = (build: string) => ({ok: true, text: async () => `<script src="main-${build}.js"></script>`});

  beforeEach(() => {
    script = document.createElement('script');
    script.setAttribute('src', 'main-OLDBUILD.js');
    document.head.appendChild(script);
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete (navigator as {serviceWorker?: unknown}).serviceWorker;
    script.remove();
    vi.unstubAllGlobals();
    TestBed.resetTestingModule();
  });

  it('fetches index.html and switches when it names another build', async () => {
    fetchMock.mockResolvedValue(page('NEWBUILD'));
    const s = service();
    const reload = vi.spyOn(s, 'reloadWhenIdle').mockImplementation(() => undefined);
    s.check();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledWith('/index.html', {cache: 'no-store'});
  });

  it('stays when index.html names the running build, or cannot be fetched', async () => {
    const s = service();
    const reload = vi.spyOn(s, 'reloadWhenIdle').mockImplementation(() => undefined);
    fetchMock.mockResolvedValueOnce(page('OLDBUILD'));
    s.check();
    fetchMock.mockResolvedValueOnce({ok: false, text: async () => ''});
    s.check();
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    s.check();
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
    await new Promise(r => setTimeout(r));
    expect(reload).not.toHaveBeenCalled();
  });

  it('leaves the looking to the service worker where it runs the page', () => {
    worker({});
    const s = service(true);
    s.check();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(TestBed.inject(SwUpdate).checkForUpdate).toHaveBeenCalled();
  });

  it('looks itself when the service worker never took over the page', async () => {
    worker(null);
    fetchMock.mockResolvedValue(page('NEWBUILD'));
    const s = service(true);
    const reload = vi.spyOn(s, 'reloadWhenIdle').mockImplementation(() => undefined);
    s.check();
    await vi.waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(TestBed.inject(SwUpdate).checkForUpdate).not.toHaveBeenCalled();
  });
});
