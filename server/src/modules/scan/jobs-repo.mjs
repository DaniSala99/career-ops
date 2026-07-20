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
        descriptionRaw: job.descriptionRaw ?? null,
        lastSeenAt: sql`now()`,
      },
    })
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
