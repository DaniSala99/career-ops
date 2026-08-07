import { and, desc, eq, gte, notInArray } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { jobs, evaluations, searchProfiles } from '../../db/schema.mjs';
import { jobMatchesSearchProfile } from '../scan/filter.mjs';
import { config } from '../../config.mjs';

/**
 * Candidate jobs for one user's daily pipeline run: recent, matching any of
 * the user's active search_profiles, not already evaluated for this user.
 *
 * Capped at `config.pipeline.maxCandidatesPerRun` (most recent first) —
 * without a cap, a broad search profile against a large `jobs` table can
 * match thousands of rows, and the caller's per-candidate liveness check
 * (a real network call, before any budget gate) running over all of them
 * synchronously can make a single pipeline run take many minutes. A
 * candidate past the cap isn't lost: it has no evaluations row yet, so the
 * next run (manual or scheduled) reconsiders it, same as this module's
 * existing budget-stop behavior.
 *
 * @param {string} userId
 * @returns {Promise<object[]>} rows from `jobs`
 */
export async function findCandidateJobs(userId) {
  const activeProfiles = await db
    .select()
    .from(searchProfiles)
    .where(and(eq(searchProfiles.userId, userId), eq(searchProfiles.isActive, true)));

  if (activeProfiles.length === 0) return [];

  const windowStart = new Date(Date.now() - config.pipeline.candidateWindowDays * 24 * 60 * 60 * 1000);

  const alreadyEvaluated = await db
    .select({ jobId: evaluations.jobId })
    .from(evaluations)
    .where(eq(evaluations.userId, userId));
  const evaluatedJobIds = alreadyEvaluated.map((r) => r.jobId);

  const recentJobs = await db
    .select()
    .from(jobs)
    .where(
      evaluatedJobIds.length > 0
        ? and(gte(jobs.firstSeenAt, windowStart), notInArray(jobs.id, evaluatedJobIds))
        : gte(jobs.firstSeenAt, windowStart),
    )
    .orderBy(desc(jobs.firstSeenAt));

  const matching = recentJobs.filter((job) => activeProfiles.some((profile) => jobMatchesSearchProfile(job, profile)));
  return matching.slice(0, config.pipeline.maxCandidatesPerRun);
}
