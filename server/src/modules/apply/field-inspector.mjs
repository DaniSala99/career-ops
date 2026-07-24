import { LIVENESS_CONTEXT_OPTIONS } from '../../../../liveness-browser.mjs';
import { getHeadlessBrowser } from '../../lib/headless-browser.mjs';

// Field-LEVEL companion to modules/apply-analysis/form-inspector.mjs (Fase 5,
// which only counts fields for the auto/assisted/manual verdict). Fase 7
// needs actual per-field labels/names so field-mapper.mjs can match them
// against the applicant's profile. Reuses the exact same single-hop
// apply-link-following navigation form-inspector.mjs validated live
// (Greenhouse: form inline; Lever: form on a separate /apply page reached
// via one "APPLY" link) — duplicated rather than imported because
// form-inspector.mjs's inspectCurrentPage returns counts, not the page
// object/fields this needs, and factoring that out isn't worth the coupling
// for two call sites.

const NAVIGATE_TIMEOUT_MS = 15_000;
const HYDRATION_WAIT_MS = 2_000;
const MIN_FIELDS_BEFORE_FOLLOWING_APPLY_LINK = 3;

async function countFormFields(page) {
  return page.$$eval('input, textarea, select', (els) => els.length);
}

/** Runs entirely inside page.evaluate — must be a self-contained function (no closures over Node-side variables). */
function extractFieldDescriptors() {
  function labelFor(el) {
    if (el.id) {
      const byFor = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
      if (byFor) return byFor.innerText.trim();
    }
    const wrappingLabel = el.closest('label');
    if (wrappingLabel) return wrappingLabel.innerText.trim();
    const ariaLabel = el.getAttribute('aria-label');
    if (ariaLabel) return ariaLabel.trim();
    const labelledBy = el.getAttribute('aria-labelledby');
    if (labelledBy) {
      const ref = document.getElementById(labelledBy);
      if (ref) return ref.innerText.trim();
    }
    // Fallback: the nearest preceding text-bearing sibling/parent-sibling —
    // common in custom-styled ATS forms with no semantic <label> at all.
    let sib = el.previousElementSibling;
    while (sib) {
      const text = sib.innerText?.trim();
      if (text && text.length < 200) return text;
      sib = sib.previousElementSibling;
    }
    return null;
  }

  const els = Array.from(document.querySelectorAll('input, textarea, select'));
  return els.map((el, index) => ({
    index,
    tag: el.tagName.toLowerCase(),
    type: el.tagName.toLowerCase() === 'input' ? (el.getAttribute('type') || 'text') : undefined,
    name: el.getAttribute('name') || undefined,
    id: el.id || undefined,
    placeholder: el.getAttribute('placeholder') || undefined,
    required: el.required || undefined,
    label: labelFor(el) || undefined,
  })).filter((f) => f.type !== 'hidden' && f.type !== 'submit' && f.type !== 'button');
}

/**
 * @param {string} url
 * @returns {Promise<{ok: true, page: import('playwright').Page, context: import('playwright').BrowserContext, fields: object[]} | {ok: false, reason: string}>}
 *
 * Returns the LIVE page/context (caller must close the context when done) —
 * unlike form-inspector.mjs's inspectApplicationForm, which closes its own
 * context before returning, this one is used immediately afterward to FILL
 * the same fields it just inventoried, so the page must stay open.
 */
export async function openAndInspectApplicationForm(url) {
  const browser = await getHeadlessBrowser();
  if (!browser) {
    return { ok: false, reason: 'Playwright browser could not be launched in this environment' };
  }

  const context = await browser.newContext(LIVENESS_CONTEXT_OPTIONS);
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATE_TIMEOUT_MS });
    await page.waitForTimeout(HYDRATION_WAIT_MS);

    let fieldCount = await countFormFields(page);
    if (fieldCount < MIN_FIELDS_BEFORE_FOLLOWING_APPLY_LINK) {
      const applyHref = await page.evaluate(() => {
        const candidates = Array.from(document.querySelectorAll('a'));
        const match = candidates.find((a) => /^apply$/i.test((a.innerText || '').trim()) && a.href);
        return match?.href ?? null;
      });
      if (applyHref) {
        await page.goto(applyHref, { waitUntil: 'domcontentloaded', timeout: NAVIGATE_TIMEOUT_MS });
        await page.waitForTimeout(HYDRATION_WAIT_MS);
        fieldCount = await countFormFields(page);
      }
    }

    const fields = await page.evaluate(extractFieldDescriptors);
    return { ok: true, page, context, fields };
  } catch (err) {
    await context.close().catch(() => {});
    return { ok: false, reason: `navigation error: ${err.message.split('\n')[0]}` };
  }
}
