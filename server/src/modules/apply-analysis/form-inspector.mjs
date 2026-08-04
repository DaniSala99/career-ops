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

// Known blind spot, confirmed live (2026-07-25) on a real SmartRecruiters
// posting (jobs.smartrecruiters.com, "Easy Apply" form): its real fields are
// custom elements (`spl-input`, `spl-textarea`, `spl-dropzone`, ...) each
// with their own shadow root, which `document.querySelectorAll` cannot see
// into — this file reports totalFieldCount: 0 for that page even though a
// real, fillable form is present. NOT hardcoded as a vendor-heuristic
// override (vendor-heuristic.mjs): the fallback for totalFieldCount === 0
// already degrades to 'manual', which is the same safe direction a
// SmartRecruiters override would produce — but for the wrong reason (missing
// fields, not a login wall or genuine complexity), so a future fix here
// (traversing open shadow roots) would silently and correctly upgrade
// SmartRecruiters to 'auto'/'assisted' without needing that override
// removed. Left as documented future work rather than worked around.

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

  // Multi-step detection (roadmap Fase 5.4's explicit "resta da fare"):
  // a single-page field inventory undercounts a form that spans several
  // steps — fields on step 2+ simply aren't in the DOM yet. Rather than
  // clicking "Next" (which would mean interacting with a real third-party
  // form before Fase 7's explicit-confirmation gate applies, and risks
  // triggering validation/analytics side effects on a page we're only
  // supposed to be inspecting), this looks for on-page signals that the
  // step structure exists, without advancing past step 1:
  //   - explicit "Step 1 of 3" / "1/3" style progress text
  //   - an ARIA progressbar (role="progressbar", or a step-indicator with
  //     aria-current="step" — the accessible pattern most SPA form
  //     libraries use for a stepper)
  //   - a "Next"/"Continue" button present with NO submit-like button
  //     visible on the current page (a real submit page always has one)
  const stepTextMatch = await page.evaluate(() => {
    const re = /\bstep\s+\d+\s+of\s+\d+\b|\b\d+\s*\/\s*\d+\s+steps?\b/i;
    return re.test(document.body?.innerText ?? '');
  });
  const hasProgressIndicator = await page.evaluate(() =>
    !!document.querySelector('[role="progressbar"], [aria-current="step"], .stepper, [class*="step-indicator"]'));
  const hasNextOnlyButton = await page.evaluate(() => {
    const labels = Array.from(document.querySelectorAll('button, input[type="submit"], input[type="button"]'))
      .map((e) => (e.innerText || e.value || '').trim().toLowerCase());
    const hasNext = labels.some((l) => /^(next|continue)\b/.test(l));
    const hasSubmit = labels.some((l) => /\b(submit|apply|send application)\b/.test(l));
    return hasNext && !hasSubmit;
  });
  const multiStep = stepTextMatch || hasProgressIndicator || hasNextOnlyButton;
  const multiStepSignals = [
    stepTextMatch && 'step-N-of-M text',
    hasProgressIndicator && 'progress indicator element',
    hasNextOnlyButton && 'Next/Continue button with no submit button on page',
  ].filter(Boolean);

  // D7.4 (server/DECISIONS.md): a mailto: link is a strong, unambiguous
  // signal the ATS has no online form at all — the posting wants a
  // human-sent email instead. Checked on the DOM (an explicit link),
  // not just the JD text, because a mailto href is a much stronger signal
  // than a plain email address appearing anywhere in the posting prose (a
  // recruiter contact for questions, not necessarily the apply channel).
  const mailtoAddress = await page.evaluate(() => {
    const link = document.querySelector('a[href^="mailto:"]');
    if (!link) return null;
    const href = link.getAttribute('href') || '';
    return href.replace(/^mailto:/i, '').split('?')[0].trim() || null;
  });

  return {
    url: page.url(),
    fieldCounts,
    openQuestionCount: fieldCounts.textarea,
    requiresLogin: hasPasswordField || (mentionsAccountWall && !mentionsOAuthOnly),
    captchaSignal,
    submitButtonLabels,
    multiStep,
    multiStepSignals,
    mailtoAddress,
  };
}

/**
 * Navigates to a job's apply page, following the single "APPLY" link hop
 * when the posting page itself has no form (Lever's shape) — shared with
 * modules/apply-execute's field mapper (Fase 7) so the hop logic has one
 * implementation, not two copies that could drift apart.
 *
 * @param {import('playwright').Page} page
 * @param {string} url
 * @returns {Promise<{fieldCount: number, followedApplyLink: boolean}>}
 */
export async function navigateToApplyPage(page, url) {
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

  return { fieldCount, followedApplyLink };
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
    const { fieldCount, followedApplyLink } = await navigateToApplyPage(page, url);
    const inventory = await inspectCurrentPage(page);
    return { ok: true, inventory: { ...inventory, followedApplyLink, totalFieldCount: fieldCount } };
  } catch (err) {
    return { ok: false, reason: `navigation error: ${err.message.split('\n')[0]}` };
  } finally {
    await context.close().catch(() => {});
  }
}
