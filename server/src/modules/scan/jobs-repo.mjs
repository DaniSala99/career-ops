import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { jobs } from '../../db/schema.mjs';

/**
 * Insert a newly-seen job, or touch last_seen_at + refresh mutable fields
 * (location/title/description can change on a repost) when the URL already
 * exists. URL is the identity key — see schema.mjs's jobs_url_unique comment
 * for why fingerprint cannot be used for this instead.
 *
 * @param {{fingerprint: string, provider: string, company: string, title: string,
 *   location?: string, remote?: boolean, url: string, descriptionRaw?: string,
 *   postedAt?: Date}} job
 * @returns {Promise<object>} the upserted row
 */
export async function upsertJob(job) {
  const [row] = await db
    .insert(jobs)
    .values({
      fingerprint: job.fingerprint || '',
      provider: job.provider,
      company: job.company,
      title: job.title,
      location: job.location ?? null,
      remote: job.remote ?? null,
      url: job.url,
      descriptionRaw: job.descriptionRaw ?? null,
      postedAt: job.postedAt ?? null,
    })
    .onConflictDoUpdate({
      target: jobs.url,
      set: {
        title: job.title,
        location: job.location ?? null,
        fingerprint: job.fingerprint || '',
        // COALESCE, not a flat overwrite: most providers never supply
        // `description` on a re-scan (only Lever/Greenhouse/Ashby do — see
        // Tier 1 in docs/superpowers/specs/2026-08-07-full-jd-fetch-design.md),
        // so a flat `job.descriptionRaw ?? null` here would silently erase a
        // description the pipeline's Tier-2 fetch (fetch-jd.mjs) already
        // fetched and saved for a job whose provider doesn't supply one at
        // scan time (Workday) the moment that job gets rescanned. A provider
        // that DOES supply a fresh value (e.g. a genuine repost with edited
        // text) still overwrites, since COALESCE only falls through on null.
        descriptionRaw: job.descriptionRaw ? job.descriptionRaw : sql`${jobs.descriptionRaw}`,
        lastSeenAt: sql`now()`,
      },
    })
    .returning();
  return row;
}

/**
 * Persists a description fetched lazily by the pipeline (fetch-jd.mjs), for
 * a job whose scan provider doesn't supply one for free. `jobs` is a shared,
 * global table (D1) — once fetched here, every user's future pipeline run
 * sees it, not just the one that triggered the fetch.
 *
 * @param {string} jobId
 * @param {string} descriptionRaw
 */
export async function updateJobDescription(jobId, descriptionRaw) {
  const [row] = await db
    .update(jobs)
    .set({ descriptionRaw })
    .where(eq(jobs.id, jobId))
    .returning();
  return row;
}

export async function markLiveness(jobId, { isLive, tier }) {
  const [row] = await db
    .update(jobs)
    .set({
      isLive,
      livenessCheckedAt: sql`now()`,
      ...(tier ? { legitimacyTier: tier } : {}),
    })
    .where(eq(jobs.id, jobId))
    .returning();
  return row;
}

export async function getJobById(jobId) {
  const [row] = await db.select().from(jobs).where(eq(jobs.id, jobId)).limit(1);
  return row ?? null;
}
