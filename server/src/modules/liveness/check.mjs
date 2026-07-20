import { checkLivenessViaApi } from '../../../../liveness-api.mjs';
import { getJobById, markLiveness } from '../scan/jobs-repo.mjs';

export class JobNotFoundError extends Error {
  constructor(jobId) {
    super(`job not found: ${jobId}`);
    this.name = 'JobNotFoundError';
  }
}

/**
 * Zero-token liveness check for one job, via its ATS API when recognized
 * (liveness-api.mjs — Greenhouse/Lever/Ashby/Workday). No Playwright fallback
 * yet: unrecognized URLs or inconclusive API responses (429/5xx/redirect/
 * network error) are reported as 'uncertain' rather than guessed at. Wiring
 * the Playwright rung (liveness-browser.mjs) is future work — see
 * ROADMAP-APP.md Fase 1 step 3 ("poi liveness").
 *
 * @param {string} jobId
 * @returns {Promise<{result: 'active'|'expired'|'uncertain', code: string, reason: string}>}
 */
export async function checkAndUpdateJobLiveness(jobId) {
  const job = await getJobById(jobId);
  if (!job) throw new JobNotFoundError(jobId);

  const verdict = (await checkLivenessViaApi(job.url)) ?? {
    result: 'uncertain',
    code: 'not_ats_or_inconclusive',
    reason: 'URL is not a recognized ATS posting, or the API check was inconclusive (no Playwright fallback wired yet)',
  };

  // Only flip is_live on a definitive verdict — 'uncertain' means "don't know
  // yet", not "treat as dead". A false 'expired' permanently hides a real job
  // (same reasoning as liveness-core.mjs's own conservative design).
  if (verdict.result !== 'uncertain') {
    await markLiveness(jobId, { isLive: verdict.result === 'active' });
  }

  return verdict;
}
