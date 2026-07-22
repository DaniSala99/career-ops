import { checkLivenessViaApi } from '../../../../liveness-api.mjs';
import { getJobById, markLiveness } from '../scan/jobs-repo.mjs';
import { checkViaBrowser } from './browser-fallback.mjs';

export class JobNotFoundError extends Error {
  constructor(jobId) {
    super(`job not found: ${jobId}`);
    this.name = 'JobNotFoundError';
  }
}

/**
 * Two-rung liveness check for one job: the zero-token ATS API first
 * (liveness-api.mjs — Greenhouse/Lever/Ashby/Workday), then a headless
 * Playwright fallback (browser-fallback.mjs, reusing liveness-browser.mjs's
 * pure checkUrlLiveness) only when the API rung is inconclusive (unrecognized
 * URL, 429/5xx/redirect/network error) — the Playwright rung was previously
 * unwired (see ROADMAP-APP.md Fase 1 step 3, "poi liveness"), now closed.
 * Both rungs stay 'uncertain' rather than guessing on anything ambiguous
 * (bot challenges included, since this server has no display for the CLI's
 * headed-browser retry) — same conservative design as liveness-core.mjs.
 *
 * @param {string} jobId
 * @returns {Promise<{result: 'active'|'expired'|'uncertain', code: string, reason: string}>}
 */
export async function checkAndUpdateJobLiveness(jobId) {
  const job = await getJobById(jobId);
  if (!job) throw new JobNotFoundError(jobId);

  let verdict = await checkLivenessViaApi(job.url);
  if (!verdict) {
    verdict = await checkViaBrowser(job.url);
  }

  // Only flip is_live on a definitive verdict — 'uncertain' means "don't know
  // yet", not "treat as dead". A false 'expired' permanently hides a real job
  // (same reasoning as liveness-core.mjs's own conservative design).
  if (verdict.result !== 'uncertain') {
    await markLiveness(jobId, { isLive: verdict.result === 'active' });
  }

  return verdict;
}
