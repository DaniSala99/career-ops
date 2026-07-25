import { classifyByVendor } from './vendor-heuristic.mjs';
import { inspectApplicationForm } from './form-inspector.mjs';
import { upsertApplyAnalysis } from './repo.mjs';

/**
 * Combines Level 1 (vendor-heuristic.mjs, zero-cost) and Level 2
 * (form-inspector.mjs, Playwright) into a final auto/assisted/manual verdict
 * and persists it (roadmap Fase 5.2). Level 2 only runs when Level 1 has no
 * definitive opinion — a forced-manual vendor (Workday, or a LinkedIn URL)
 * never needs a browser at all.
 *
 * @param {{id: string, url: string, provider: string}} job
 */
export async function analyzeJobApplication(job) {
  const vendorVerdict = classifyByVendor(job);

  if (vendorVerdict.mode) {
    return upsertApplyAnalysis(job.id, {
      mode: vendorVerdict.mode,
      atsVendor: vendorVerdict.atsVendor,
      formInventory: { level: 1, reason: vendorVerdict.reason },
      hasCaptcha: false,
      requiresLogin: false,
    });
  }

  const inspection = await inspectApplicationForm(job.url);

  if (!inspection.ok) {
    // Roadmap Fase 5.4's own rule: "se la mappatura fallisce → degrada da
    // AUTO ad ASSISTITO, mai errore silenzioso" — never claim 'auto' (or
    // 'manual', which would wrongly discourage a possibly-fine application)
    // without evidence; 'assisted' means "hand this to the user with a
    // caveat", which is what an inconclusive inspection actually warrants.
    return upsertApplyAnalysis(job.id, {
      mode: 'assisted',
      atsVendor: vendorVerdict.atsVendor,
      formInventory: { level: 2, inspectionFailed: true, reason: inspection.reason },
      hasCaptcha: false,
      requiresLogin: false,
    });
  }

  const { inventory } = inspection;
  const hasCaptcha = inventory.captchaSignal === 'interactive_challenge';
  const requiresLogin = inventory.requiresLogin;

  let mode;
  if (hasCaptcha || requiresLogin) {
    // Roadmap §3/Fase 7: never automate CAPTCHA-solving or a login wall.
    mode = 'manual';
  } else if (inventory.openQuestionCount > 0) {
    // Custom open-ended questions (a <textarea>, e.g. "Why Anthropic?" on a
    // real Greenhouse posting inspected live) need generated answers a human
    // reviews — the roadmap's own definition of ASSISTITO, not AUTO.
    mode = 'assisted';
  } else if (inventory.totalFieldCount === 0) {
    // No form found at all (even after the single apply-link hop) — nothing
    // to map, conservative default rather than guessing 'auto'.
    mode = 'manual';
  } else if (inventory.multiStep) {
    // A single-page inventory only sees step 1 — fields on later steps are
    // invisible to it, so an 'auto' verdict here would be unearned (this is
    // the roadmap's own rule: "se la mappatura fallisce -> degrada da AUTO
    // ad ASSISTITO, mai errore silenzioso"). Not 'manual': a multi-step form
    // without a login wall or CAPTCHA is still something the user can review
    // and confirm step by step, which is exactly what ASSISTITO means.
    mode = 'assisted';
  } else {
    mode = 'auto';
  }

  return upsertApplyAnalysis(job.id, {
    mode,
    atsVendor: vendorVerdict.atsVendor,
    formInventory: { level: 2, ...inventory },
    hasCaptcha,
    requiresLogin,
  });
}
