import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { applications, jobs, applyAnalyses, contactLookups } from '../../db/schema.mjs';

// A light projection of apply_analyses (Fase 5) for the tracker list/detail
// views — just the verdict, not the full formInventory JSON blob (that stays
// behind GET /apply-analysis/:jobId's own on-demand detail view). LEFT JOINed
// because most jobs won't have an analysis yet (it's only triggered on a
// right/up swipe — see swipes/repo.mjs), so this is null, not missing.
const applyAnalysisProjection = {
  mode: applyAnalyses.mode,
  atsVendor: applyAnalyses.atsVendor,
  hasCaptcha: applyAnalyses.hasCaptcha,
  requiresLogin: applyAnalyses.requiresLogin,
};

// Mirrors applyAnalysisProjection above — same LEFT JOIN reasoning: most
// applications have no contact lookup yet (it's only triggered by the
// explicit "Trova contatto" button), so this is null, not missing.
// IMPORTANT: emailVerified MUST be the first key. Drizzle ORM uses the first
// key in a nested projection as its sentinel for "did this LEFT JOIN match a
// row" — if name were first (nullable), Drizzle would collapse the entire
// contact object to null even when name is null but emailVerified is true.
// See server/DECISIONS.md D15 and the task 7 fix report.
const contactProjection = {
  emailVerified: contactLookups.emailVerified,
  name: contactLookups.name,
  title: contactLookups.title,
  email: contactLookups.email,
  linkedinUrl: contactLookups.linkedinUrl,
  draftLinkedinMessage: contactLookups.draftLinkedinMessage,
  draftEmailSubject: contactLookups.draftEmailSubject,
  draftEmailBody: contactLookups.draftEmailBody,
};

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
    .select({ application: applications, job: jobs, applyAnalysis: applyAnalysisProjection, contact: contactProjection })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .leftJoin(applyAnalyses, eq(applyAnalyses.jobId, jobs.id))
    .leftJoin(contactLookups, eq(contactLookups.applicationId, applications.id))
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .limit(1);
  if (!row) return null;
  // A LEFT JOIN with no match still returns a row shaped like the
  // projection, every field null — collapse that to a plain `null` so the
  // caller can do a simple truthy check instead of "is every field null".
  if (row.applyAnalysis && row.applyAnalysis.mode === null) row.applyAnalysis = null;
  if (row.contact && row.contact.emailVerified === null) row.contact = null;
  return row;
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

  const rows = await db
    .select({ application: applications, job: jobs, applyAnalysis: applyAnalysisProjection, contact: contactProjection })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .leftJoin(applyAnalyses, eq(applyAnalyses.jobId, jobs.id))
    .leftJoin(contactLookups, eq(contactLookups.applicationId, applications.id))
    .where(and(...conditions))
    .orderBy(desc(applications.updatedAt));

  // See getApplicationWithJob's comment — collapse an all-null LEFT JOIN miss to `null`.
  for (const row of rows) {
    if (row.applyAnalysis && row.applyAnalysis.mode === null) row.applyAnalysis = null;
    if (row.contact && row.contact.emailVerified === null) row.contact = null;
  }
  return rows;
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
