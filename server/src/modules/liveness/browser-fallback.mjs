import { checkUrlLiveness, newLivenessPage } from '../../../../liveness-browser.mjs';
import { getHeadlessBrowser } from '../../lib/headless-browser.mjs';

// The Playwright rung of the liveness ladder (roadmap Fase 1 step 3, "poi
// liveness" — see check.mjs's own comment on why this was deferred). Reuses
// liveness-browser.mjs's checkUrlLiveness pure function unchanged; this file
// only owns per-check page lifecycle — the browser process itself is a
// shared singleton (lib/headless-browser.mjs), also used by Fase 5's form
// inspector, which the CLI (check-liveness.mjs) doesn't need to worry about.
//
// Headless only — check-liveness.mjs's headed-browser retry (for anti-bot
// challenges specifically) needs a real display, which a server container
// doesn't have. A challenge result here stays 'uncertain' rather than
// escalating further; same conservative "don't know" over "guessed wrong"
// stance as the rest of this ladder.

/**
 * @param {string} url
 * @returns {Promise<{result: 'active'|'expired'|'uncertain', code: string, reason: string}>}
 */
export async function checkViaBrowser(url) {
  const browser = await getHeadlessBrowser();
  if (!browser) {
    return {
      result: 'uncertain',
      code: 'browser_unavailable',
      reason: 'Playwright browser could not be launched in this environment',
    };
  }

  const page = await newLivenessPage(browser);
  try {
    return await checkUrlLiveness(page, url);
  } finally {
    await page.context().close().catch(() => {});
  }
}
