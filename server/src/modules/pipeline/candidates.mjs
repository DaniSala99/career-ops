import { and, eq, gte, notInArray } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { jobs, evaluations, searchProfiles } from '../../db/schema.mjs';
import { jobMatchesSearchProfile } from '../scan/filter.mjs';
import { config } from '../../config.mjs';

/**
 * Candidate jobs for one user's daily pipeline run: recent, matching any of
 * the user's active search_profiles, not already evaluated for this user.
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
    );

  return recentJobs.filter((job) => activeProfiles.some((profile) => jobMatchesSearchProfile(job, profile)));
}
