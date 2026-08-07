import { eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { config } from '../../config.mjs';
import { users } from '../../db/schema.mjs';
import { findCandidateJobs } from './candidates.mjs';
import { checkAndUpdateJobLiveness } from '../liveness/check.mjs';
import { mapWithConcurrency } from '../scan/run-scan.mjs';
import { ensureJobDescription, createJdFetchBudget } from './fetch-jd.mjs';
import { passesZeroLlmPrescore } from './prescore.mjs';
import { getSpentTodayUsd, getDailyBudgetUsd } from './budget.mjs';
import { getCanonicalCv, CvNotFoundError } from '../evaluate/documents-repo.mjs';
import { evaluateJobForUser } from '../evaluate/run-evaluate.mjs';
import { sendDailyDigest } from '../mail/send-digest.mjs';

// Liveness checks are independent per job (no shared mutable state between
// candidates), unlike the budget-gated evaluate step below — so this phase
// can run concurrently without changing which candidates end up evaluated
// or in what order. Found live: even capped at 150 candidates (see
// config.pipeline.maxCandidatesPerRun), running these fully sequentially
// took ~2 minutes end-to-end (mostly real network round-trips to ATS APIs,
// some via the slower Playwright fallback) — long enough that the GitHub
// Codespaces port-forwarding proxy killed the connection before the manual
// "Cerca ora" request ever got a response, surfacing as "failed to fetch"
// even though the server kept working. Same modest concurrency as
// run-scan.mjs's PER_PROVIDER_CONCURRENCY, for the same "don't hammer any
// one ATS host" courtesy reasoning.
const LIVENESS_CONCURRENCY = 10;

/**
 * The per-user daily pipeline (roadmap Fase 2 step 1, minus the global scan —
 * see modules/pipeline/queue.mjs for why that's a separate scheduled job):
 * candidates -> liveness -> zero-LLM pre-score -> budget-gated LLM evaluate
 * -> digest (Fase 3). Reuses every Fase 1/2 module as-is; this file only
 * orchestrates.
 *
 * @param {string} userId
 * @returns {Promise<{candidatesFound: number, liveExcluded: number,
 *   prescoreExcluded: number, evaluated: number, budgetStopped: boolean,
 *   digest: {sent: boolean, reason?: string, entryCount?: number} | null,
 *   errors: Array<{jobId: string, error: string}>}>}
 */
export async function runDailyPipelineForUser(userId) {
  const summary = {
    candidatesFound: 0,
    liveExcluded: 0,
    prescoreExcluded: 0,
    evaluated: 0,
    budgetStopped: false,
    digest: null,
    errors: [],
  };

  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) {
    summary.errors.push({ jobId: null, error: `user not found: ${userId}` });
    return summary;
  }

  let cv;
  try {
    cv = await getCanonicalCv(userId);
  } catch (err) {
    if (err instanceof CvNotFoundError) {
      summary.errors.push({ jobId: null, error: err.message });
      return summary;
    }
    throw err;
  }

  const candidates = await findCandidateJobs(userId);
  summary.candidatesFound = candidates.length;

  const dailyBudget = getDailyBudgetUsd(user.spendTier);

  // Concurrent pre-pass: resolve every candidate's liveness result up front
  // (see LIVENESS_CONCURRENCY above) instead of one real network call at a
  // time inside the sequential loop below. Also ensures a description is
  // present (fetch-jd.mjs, Tier 2 — see docs/superpowers/specs/
  // 2026-08-07-full-jd-fetch-design.md) for any candidate that survives
  // liveness but has none yet — skipped for an already-expired job so that
  // work is never wasted on a dead posting.
  const jdBudget = createJdFetchBudget();
  const livenessResults = await mapWithConcurrency(candidates, LIVENESS_CONCURRENCY, async (job) => {
    let liveness;
    try {
      liveness = await checkAndUpdateJobLiveness(job.id);
    } catch (err) {
      return { error: `liveness check failed: ${err.message}` };
    }
    if (liveness.result === 'expired') return { liveness };
    const descriptionRaw = await ensureJobDescription(job, jdBudget);
    return { liveness, descriptionRaw };
  });

  let evaluateAttempts = 0;
  for (let i = 0; i < candidates.length; i++) {
    const job = candidates[i];
    const { liveness, error, descriptionRaw } = livenessResults[i];
    // Only exclude a definitive 'expired' — same conservative rule
    // liveness itself applies (see modules/liveness/check.mjs).
    if (error) {
      summary.errors.push({ jobId: job.id, error });
      continue;
    }
    if (liveness.result === 'expired') {
      summary.liveExcluded += 1;
      continue;
    }
    if (descriptionRaw) job.descriptionRaw = descriptionRaw; // freshly fetched this run — not yet on the in-memory candidate

    if (!job.descriptionRaw || !passesZeroLlmPrescore(job.descriptionRaw, cv.content)) {
      summary.prescoreExcluded += 1;
      continue;
    }

    // Count-based cap, independent of the $ budget below — found live: a
    // free-tier BYOK provider (Gemini) always reports costUsd "0.000000", so
    // spentSoFar >= dailyBudget never trips and nothing else bounded how
    // many sequential real LLM calls one run could attempt (see
    // MAX_EVALUATIONS_PER_RUN's own comment in config.mjs). Checked against
    // *attempts*, not `summary.evaluated` (successes only) — found live a
    // second time the same session: once Gemini's free-tier daily quota was
    // actually exhausted, every call failed fast with a real 429, so
    // `evaluated` never reached the cap and the loop kept attempting every
    // remaining prescore-surviving candidate (123 in one real run) instead
    // of stopping. Attempt-based counting bounds worst-case work regardless
    // of the provider's success rate.
    if (evaluateAttempts >= config.pipeline.maxEvaluationsPerRun) {
      summary.budgetStopped = true;
      break; // same "picked up next run" pattern as the $ budget stop below
    }

    const spentSoFar = await getSpentTodayUsd(userId);
    if (spentSoFar >= dailyBudget) {
      summary.budgetStopped = true;
      break; // remaining candidates have no evaluations row yet -> picked up by tomorrow's run
    }

    evaluateAttempts += 1;
    try {
      await evaluateJobForUser(userId, job.id);
      summary.evaluated += 1;
    } catch (err) {
      // One candidate's failure (bad JD, malformed report, no LLM key in
      // this environment, ...) must not abort the rest of the run.
      summary.errors.push({ jobId: job.id, error: err.message });
    }
  }

  // Same flag that gates whether this pipeline runs at all (bootstrapSchedulers,
  // queue.mjs) — a user who doesn't want the daily pipeline doesn't want a
  // digest either. A digest failure (no RESEND_API_KEY in this environment,
  // a Resend API error, ...) is logged in errors[], not fatal to the job.
  if (user.digestEnabled) {
    try {
      summary.digest = await sendDailyDigest(userId);
    } catch (err) {
      summary.errors.push({ jobId: null, error: `digest send failed: ${err.message}` });
    }
  }

  return summary;
}
