import { getHeadlessBrowser } from '../../lib/headless-browser.mjs';

// Tier 2b of docs/superpowers/specs/2026-08-07-full-jd-fetch-design.md — the
// generic, provider-agnostic fallback for any job whose ATS has no known
// free (Tier 1) or per-job API (Tier 2a, Workday) path to the description.
// Reuses the same shared Chromium singleton already validated by
// modules/liveness/browser-fallback.mjs and modules/apply-analysis/
// form-inspector.mjs — a third consumer, no new browser-lifecycle code.

const MIN_JD_LENGTH = 200; // same threshold modules/tailor's InsufficientJdError uses

/**
 * @param {string} url
 * @returns {Promise<string|null>} plain visible page text, or null if the
 *   browser is unavailable, navigation fails, or the extracted text is too
 *   short to be a usable job description.
 */
export async function fetchJdViaBrowser(url) {
  const browser = await getHeadlessBrowser();
  if (!browser) return null;

  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15_000 });
    const text = await page.evaluate(() => document.body?.innerText ?? '');
    const cleaned = text.replace(/\s+/g, ' ').trim();
    return cleaned.length >= MIN_JD_LENGTH ? cleaned : null;
  } catch {
    return null;
  } finally {
    await context.close().catch(() => {});
  }
}
