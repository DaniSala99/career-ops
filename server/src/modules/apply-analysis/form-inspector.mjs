import { LIVENESS_CONTEXT_OPTIONS } from '../../../../liveness-browser.mjs';
import { getHeadlessBrowser } from '../../lib/headless-browser.mjs';

// Level 2 of the Fase 5 classifier (ROADMAP-APP.md Fase 5.1): a Playwright
// inventory of the ACTUAL application form, for jobs the vendor heuristic
// (vendor-heuristic.mjs) can't confidently classify alone. Grounded in real
// pages during development, not assumed:
//   - A real Greenhouse posting (job-boards.greenhouse.io/anthropic/...) has
//     the form INLINE on the posting page itself — 3 <textarea> open
//     questions ("Why Anthropic?" among them), a reCAPTCHA script tag but no
//     visible challenge iframe, no password field.
//   - A real Lever posting (jobs.lever.co/palantir/...) has ZERO form fields
//     on the posting page — the form only exists on a separate `/apply` URL,
//     reached via an "APPLY" link. That page then has 76 fields incl. 2
//     <textarea>s, no password field.
// Both facts shape the design below: a single-hop "click through to the
// apply page if this one has no fields" step, and <textarea> count as the
// concrete signal for "has custom open-ended questions" (roadmap's own
// ASSISTITO trigger: "domande custom... richiede generazione + revisione
// umana") rather than trying to guess intent from field names/ids, which
// providers like Greenhouse obscure behind custom-styled dropdown widgets
// anyway (confirmed live: many fields render as unlabeled `<input>`s with no
// `name`/`id`, not a reliable mapping target without deeper, provider-specific
// work — left as documented future maintenance per the roadmap's own "non
// sottovalutarla" warning, not silently pretended away here).

const NAVIGATE_TIMEOUT_MS = 15_000;
const HYDRATION_WAIT_MS = 2_000;
const MIN_FIELDS_BEFORE_FOLLOWING_APPLY_LINK = 3;

async function countFormFields(page) {
  return page.$$eval('input, textarea, select', (els) => els.length);
}

async function inspectCurrentPage(page) {
  const fieldCounts = await page.evaluate(() => {
    const count = (sel) => document.querySelectorAll(sel).length;
    return {
      text: count('input[type="text"], input:not([type])'),
      email: count('input[type="email"]'),
      tel: count('input[type="tel"]'),
      file: count('input[type="file"]'),
      checkbox: count('input[type="checkbox"]'),
      radio: count('input[type="radio"]'),
      select: count('select'),
      textarea: count('textarea'),
    };
  });

  const bodyText = await page.evaluate(() => document.body?.innerText ?? '');
  const hasPasswordField = await page.evaluate(() => !!document.querySelector('input[type="password"]'));
  const mentionsAccountWall = /\b(sign in|log in|create an? account|create your account)\b/i.test(bodyText);
  const mentionsOAuthOnly = /\b(continue with google|continue with linkedin|apply with linkedin)\b/i.test(bodyText);

  // A real bug caught live, not a hypothetical: an early version treated ANY
  // recaptcha/hcaptcha iframe as an interactive challenge, which forced both
  // a real Greenhouse AND a real Lever posting to 'manual' — but real users
  // apply to both every day without solving anything. The iframe's own src
  // carries `size=invisible` for Google's invisible v3/enterprise variant
  // (confirmed on the live Greenhouse page: `.../anchor?...&size=invisible...`,
  // plus a `.grecaptcha-badge` element) — that's a silent scoring badge, not
  // a solve-this-puzzle box. Only an iframe WITHOUT that marker (checkbox
  // `size=normal`/`size=compact`, or the challenge `bframe`) counts as
  // actually blocking.
  const captchaIframeInfo = await page.evaluate(() => {
    const iframe = document.querySelector('iframe[src*="recaptcha"], iframe[src*="hcaptcha"]');
    if (!iframe) return { present: false, invisible: false };
    const src = iframe.getAttribute('src') || '';
    const invisible = /size=invisible/i.test(src) || !!document.querySelector('.grecaptcha-badge');
    return { present: true, invisible };
  });
  const hasCaptchaScript = await page.evaluate(() =>
    !!document.querySelector('script[src*="recaptcha"], script[src*="hcaptcha"], .g-recaptcha, [class*="hcaptcha"]'));
  const captchaSignal = !captchaIframeInfo.present
    ? (hasCaptchaScript ? 'badge_only' : 'none')
    : captchaIframeInfo.invisible
      ? 'badge_only'
      : 'interactive_challenge';

  const submitButtonLabels = await page.$$eval('button, input[type="submit"]', (els) =>
    els.map((e) => (e.innerText || e.value || '').trim()).filter(Boolean).slice(0, 10));

  return {
    url: page.url(),
    fieldCounts,
    openQuestionCount: fieldCounts.textarea,
    requiresLogin: hasPasswordField || (mentionsAccountWall && !mentionsOAuthOnly),
    captchaSignal,
    submitButtonLabels,
  };
}

/**
 * @param {string} url
 * @returns {Promise<{ok: true, inventory: object} | {ok: false, reason: string}>}
 */
export async function inspectApplicationForm(url) {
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
    let followedApplyLink = false;

    // Single hop only (never chase a chain of redirects/links) — confirmed
    // live this is exactly what Lever needs (posting page has 0 fields, one
    // "APPLY" link to a separate page with the real form) and what
    // Greenhouse does NOT need (form already inline).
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
        followedApplyLink = true;
      }
    }

    const inventory = await inspectCurrentPage(page);
    return { ok: true, inventory: { ...inventory, followedApplyLink, totalFieldCount: fieldCount } };
  } catch (err) {
    return { ok: false, reason: `navigation error: ${err.message.split('\n')[0]}` };
  } finally {
    await context.close().catch(() => {});
  }
}
