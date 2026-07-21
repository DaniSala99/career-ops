import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { applications, jobs } from '../../db/schema.mjs';

// Scoping every read/write to (id AND userId) together — same pattern as
// search-profiles/repo.mjs — so another user's application 404s exactly like
// one that doesn't exist. Never leak cross-user existence (D1).

export async function getApplication(userId, id) {
  const [row] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .limit(1);
  return row ?? null;
}

/**
 * Same lookup as getApplication, joined with the job (company/title/url) —
 * a tracker detail view needs those to render anything meaningful, and the
 * bare application row alone (just a jobId) forces a second round-trip.
 */
export async function getApplicationWithJob(userId, id) {
  const [row] = await db
    .select({ application: applications, job: jobs })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function getApplicationByUserAndJob(userId, jobId) {
  const [row] = await db
    .select()
    .from(applications)
    .where(and(eq(applications.userId, userId), eq(applications.jobId, jobId)))
    .limit(1);
  return row ?? null;
}

/**
 * Creates a tracked application for (userId, jobId). Mirrors the tracker rule
 * from AGENTS.md ("NEVER create new entries in applications.md if company+role
 * already exists — update the existing entry"): a second create call for a
 * jobId the user already tracks does not insert a duplicate row (blocked by
 * applications_user_job_unique) and does not error either — it returns the
 * existing row untouched, same idempotent-create pattern as swipes/repo.mjs.
 * The route layer uses `created` to pick 201 vs 200.
 *
 * @returns {Promise<{row: object, created: boolean}>}
 */
export async function createApplication(userId, values) {
  const [inserted] = await db
    .insert(applications)
    .values({ userId, ...values })
    .onConflictDoNothing({ target: [applications.userId, applications.jobId] })
    .returning();
  if (inserted) return { row: inserted, created: true };

  const existing = await getApplicationByUserAndJob(userId, values.jobId);
  return { row: existing, created: false };
}

/**
 * Updates a tracked application. When `status` transitions INTO 'applied'
 * (not merely re-confirmed) and the caller didn't explicitly set appliedAt,
 * stamps it to now — same "only on an actual transition" guard as
 * set-status.mjs's followupSeedCandidate, and returns the same signal here so
 * a caller can seed a follow-up cadence later (followup-cadence.mjs is not
 * wired to this service yet — see server/README.md).
 *
 * @returns {Promise<{row: object, transitionedToApplied: boolean}|null>}
 */
export async function updateApplication(userId, id, patch) {
  const current = await getApplication(userId, id);
  if (!current) return null;

  const transitionedToApplied = patch.status === 'applied' && current.status !== 'applied';
  const values = { ...patch, updatedAt: sql`now()` };
  if (transitionedToApplied && values.appliedAt === undefined) {
    values.appliedAt = sql`now()`;
  }

  const [row] = await db
    .update(applications)
    .set(values)
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .returning();
  return row ? { row, transitionedToApplied } : null;
}

/**
 * All (or status-filtered) of a user's tracked applications, each joined with
 * its job (company, title) — the shape the tracker list view, digest content
 * (listApplicationsAwaitingFollowup below), and Gmail reply matching
 * (modules/gmail/ingest.mjs) all need, since none of them have any use for a
 * bare jobId without the job it points to.
 *
 * @param {string} userId
 * @param {{status?: string}} [options]
 */
export async function listApplicationsWithJobs(userId, { status } = {}) {
  const conditions = [eq(applications.userId, userId)];
  if (status) conditions.push(eq(applications.status, status));

  return db
    .select({ application: applications, job: jobs })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(and(...conditions))
    .orderBy(desc(applications.updatedAt));
}

/**
 * Applications awaiting a follow-up nudge: status 'applied' and appliedAt at
 * least `days` ago. A simplified stand-in for followup-cadence.mjs's cadence
 * engine, not a port of it — that CLI script also remembers *how many*
 * follow-ups were already sent (via data/follow-ups.md) so it can space a
 * first nudge from a subsequent one; there is no follow-up-history table in
 * this schema yet, so every call surfaces the same aging application again
 * rather than tracking what was already suggested. Honest simplification,
 * not a silent gap — see server/README.md.
 *
 * @param {string} userId
 * @param {{days: number}} options
 */
export async function listApplicationsAwaitingFollowup(userId, { days }) {
  const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
  return db
    .select({ application: applications, job: jobs })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(and(
      eq(applications.userId, userId),
      eq(applications.status, 'applied'),
      lte(applications.appliedAt, cutoff),
    ))
    .orderBy(applications.appliedAt);
}

export async function deleteApplication(userId, id) {
  const [row] = await db
    .delete(applications)
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .returning();
  return row ?? null;
}
