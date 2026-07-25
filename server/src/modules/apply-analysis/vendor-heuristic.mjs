// Level 1 of the Fase 5 classifier (ROADMAP-APP.md Fase 5.1): a zero-cost,
// no-network verdict from the job's ATS provider id alone (jobs.provider —
// see modules/scan/providers.mjs, matches a providers/*.mjs module name).
// Deliberately conservative and small: only the vendors the roadmap itself
// was confident about get a definitive verdict; everything else is
// 'unknown' and falls through to the Playwright form inspection (Level 2,
// form-inspector.mjs) rather than guessing from a provider name alone.

// Standard, predictable hosted forms — the roadmap's own examples of
// "quasi sempre auto-compilabili" / "semplice".
const AUTO_CANDIDATE_PROVIDERS = new Set(['greenhouse', 'ashby', 'lever']);

// Multi-step flows that typically require creating an account first — the
// roadmap's own example of "quasi mai full-auto". 'successfactors' verified
// live (2026-07-25, career4.successfactors.com): the application page is
// gated behind a real sign-in/create-account wall (password field +
// "Create an account to apply") before any job-specific form is reachable —
// same shape as the Workday evidence already on file, so it's held to the
// same bar rather than assumed from vendor reputation alone.
const MANUAL_FORCED_PROVIDERS = new Set(['workday', 'successfactors']);

// Never automate a flow that would need the user's own login credentials
// handled server-side (roadmap §3 risk: "rischio ban dell'account
// dell'utente") — a URL-level check because no provider in providers/ is
// literally named "linkedin" today, but a job.url could still point there
// (e.g. surfaced via a generic parser), and this must not depend on which
// provider module happened to find it.
const NEVER_AUTOMATE_URL_PATTERNS = [/linkedin\.com/i];

/**
 * @param {{provider: string, url: string}} job
 * @returns {{mode: 'auto'|'assisted'|'manual'|null, atsVendor: string, reason: string}}
 *   mode is null when Level 1 has no definitive opinion — the caller (classify.mjs)
 *   falls through to Level 2 in that case. 'assisted' is never returned here:
 *   Level 1 only ever asserts confident 'auto'/'manual' or defers.
 */
export function classifyByVendor(job) {
  const atsVendor = job.provider || 'unknown';

  if (NEVER_AUTOMATE_URL_PATTERNS.some((re) => re.test(job.url))) {
    return { mode: 'manual', atsVendor, reason: 'URL matches a platform this system never automates (e.g. LinkedIn) — never handles the user\'s own login server-side' };
  }
  if (MANUAL_FORCED_PROVIDERS.has(atsVendor)) {
    return { mode: 'manual', atsVendor, reason: `${atsVendor} typically requires account creation and a multi-step flow — rarely full-auto` };
  }
  if (AUTO_CANDIDATE_PROVIDERS.has(atsVendor)) {
    return { mode: null, atsVendor, reason: `${atsVendor} usually has a standard, predictable form — confirming with a form inspection` };
  }
  return { mode: null, atsVendor, reason: `${atsVendor} has no known heuristic — needs a form inspection` };
}
