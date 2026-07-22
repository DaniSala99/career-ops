import { chromium } from 'playwright';

// Shared lazy-singleton headless Chromium instance for the whole server
// process — used by modules/liveness/browser-fallback.mjs (Fase 1's
// Playwright liveness rung) and modules/apply-analysis/form-inspector.mjs
// (Fase 5's form inspection), so two independent Playwright-driven checks
// don't each launch and hold their own browser process.
let browserPromise = null;

/**
 * A real failure caught live, not a hypothetical: the first version cached
 * `chromium.launch()`'s resolved browser forever, with no check for whether
 * it was still alive — under memory pressure the underlying Chromium process
 * can die on its own between calls, and every subsequent call then failed
 * with "Target page, context or browser has been closed" instead of
 * recovering. `isConnected()` catches that and relaunches once.
 */
export async function getHeadlessBrowser() {
  if (browserPromise) {
    const existing = await browserPromise.catch(() => null);
    if (existing?.isConnected()) return existing;
    browserPromise = null; // stale or failed — fall through and relaunch
  }

  browserPromise = chromium.launch({ headless: true }).catch(() => null);
  return browserPromise;
}

/** Call from the server's shutdown hook — mirrors closeDatabaseConnection/closeRedisConnection. */
export async function closeHeadlessBrowser() {
  if (!browserPromise) return;
  const browser = await browserPromise.catch(() => null);
  if (browser) await browser.close().catch(() => {});
  browserPromise = null;
}
