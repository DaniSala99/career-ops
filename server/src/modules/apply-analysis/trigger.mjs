import { getJobById } from '../scan/jobs-repo.mjs';
import { getApplyAnalysis } from './repo.mjs';
import { analyzeJobApplication } from './classify.mjs';

/**
 * Fire-and-forget analysis trigger for the swipe flow (roadmap Fase 5: "per
 * ogni offerta che riceve un like, il sistema risponde..."). Never awaited by
 * the caller (swipes/repo.mjs's createSwipe) — a Playwright form inspection
 * takes 3-7s (verified live building modules/apply-analysis), far too slow
 * to hold up a swipe's own response.
 *
 * Skips work entirely if an analysis already exists for this job:
 * apply_analyses is per-JOB, not per-user (schema.mjs), so if one user's
 * like already triggered it, a second user liking the SAME job doesn't
 * need to repeat the Playwright pass — same reasoning as run-scan.mjs
 * treating `jobs` as a shared table.
 */
export function triggerApplyAnalysis(jobId) {
  getApplyAnalysis(jobId)
    .then(async (existing) => {
      if (existing) return;
      const job = await getJobById(jobId);
      if (!job) return;
      await analyzeJobApplication(job);
    })
    .catch((err) => {
      // Best-effort background work — a failed trigger must never surface as
      // a swipe error. classify.mjs itself already degrades to 'assisted' on
      // an inspection failure; this catch is only for something failing
      // before classify.mjs's own handling could apply (e.g. getJobById
      // throwing), so it isn't a silent duplicate of that logic.
      console.error('[apply-analysis] trigger failed', { jobId, error: err.message });
    });
}
