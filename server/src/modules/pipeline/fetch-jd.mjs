import { isWorkdayJobUrl, fetchWorkdayJobDescription } from '../../../../providers/workday.mjs';
import { updateJobDescription } from '../scan/jobs-repo.mjs';
import { fetchJdViaBrowser } from './fetch-jd-fallback.mjs';
import { config } from '../../config.mjs';

const MIN_JD_LENGTH = 200; // same threshold modules/tailor's InsufficientJdError uses

// Shared across one runDailyPipelineForUser call (module-level state would
// leak across concurrent users/runs in the same process — this counter is
// created fresh per run and passed in, never a module-level global).
export function createJdFetchBudget() {
  return { browserFetchesUsed: 0 };
}

/**
 * Ensures a candidate job has a usable description, fetching one lazily if
 * missing — Tier 2 of docs/superpowers/specs/2026-08-07-full-jd-fetch-design.md
 * (Tier 1, the free at-scan-time path for Greenhouse/Ashby/Lever, lives in
 * providers/ and needs no pipeline involvement). Tries the cheap Workday
 * per-job JSON endpoint first when recognizable from the URL, then falls
 * back to the shared headless browser for everyone else — bounded by
 * `budget.browserFetchesUsed` against `config.pipeline.maxBrowserJdFetchesPerRun`
 * so this stays the one deliberately slow step in the pipeline and can't
 * reopen the proxy-timeout problem the liveness concurrency fix already
 * closed today.
 *
 * On success, persists the description to the shared `jobs` table (D1) —
 * every user's future pipeline run benefits from this job being enriched
 * once, not just the run that triggered the fetch.
 *
 * @param {{id: string, url: string, descriptionRaw?: string|null}} job
 * @param {{browserFetchesUsed: number}} budget
 * @returns {Promise<string|null>} the description (existing or freshly
 *   fetched), or null if still unavailable after trying.
 */
export async function ensureJobDescription(job, budget) {
  if (job.descriptionRaw && job.descriptionRaw.length >= MIN_JD_LENGTH) return job.descriptionRaw;

  let text = null;
  if (isWorkdayJobUrl(job.url)) {
    text = await fetchWorkdayJobDescription(job.url).catch(() => null);
  }

  if (!text && budget.browserFetchesUsed < config.pipeline.maxBrowserJdFetchesPerRun) {
    budget.browserFetchesUsed += 1;
    text = await fetchJdViaBrowser(job.url).catch(() => null);
  }

  if (text && text.length >= MIN_JD_LENGTH) {
    await updateJobDescription(job.id, text);
    return text;
  }

  return null;
}
