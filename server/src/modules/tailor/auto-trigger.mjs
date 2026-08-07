import { tailorCvForApplication } from './run-cv-tailor.mjs';
import { tailorCoverLetterForApplication } from './run-cover-letter-tailor.mjs';
import { createMessage } from '../chat/repo.mjs';

const CHAT_ACTION_NOTE = {
  cv: 'Ho generato il CV su misura per questa candidatura. Puoi vederlo e scaricarlo dal Tracker.',
  coverLetter: 'Ho generato la cover letter su misura per questa candidatura. Puoi vederla e scaricarla dal Tracker.',
};

async function tailorAndNotify(kind, tailorFn, userId, applicationId) {
  try {
    await tailorFn(userId, applicationId);
    await createMessage(userId, applicationId, 'assistant', CHAT_ACTION_NOTE[kind]);
  } catch (err) {
    // Graceful no-op for the common case (no canonical CV/cover letter
    // uploaded yet — e.g. a brand-new user's very first right-swipe) as well
    // as any other tailoring failure (LLM boundary, fabrication guardrail,
    // missing JD text). Never surfaces as a swipe error — same fire-and-forget
    // contract as apply-analysis/trigger.mjs and chat/seed.mjs. The Tracker's
    // manual "Tailor CV"/"Tailor Cover letter" buttons stay available as a
    // fallback (see TrackerPage.tsx's TailorActions).
    console.error(`[tailor] auto-trigger (${kind}) failed`, { userId, applicationId, error: err.message });
  }
}

/**
 * Fires CV + cover letter tailoring automatically on a "mi interessa" swipe
 * (D17, server/DECISIONS.md — supersedes D9's "always a deliberate,
 * per-application action"). Reuses the exact same D8 in-place LaTeX
 * patching the Tracker's own manual buttons call — no separate generation
 * path. Runs both independently in parallel: one missing canonical document
 * (e.g. only a CV uploaded, no cover letter yet) must not block the other.
 * Never awaited by the caller (swipes/repo.mjs's createSwipe) — a real LLM
 * tailoring call can take several seconds, far too slow to hold up a
 * swipe's own response.
 */
export function triggerAutoTailoring(userId, applicationId) {
  tailorAndNotify('cv', tailorCvForApplication, userId, applicationId);
  tailorAndNotify('coverLetter', tailorCoverLetterForApplication, userId, applicationId);
}
