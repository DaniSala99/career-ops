import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { swipes } from '../../db/schema.mjs';
import { createApplication } from '../applications/repo.mjs';
import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';

export async function getSwipeByUserAndJob(userId, jobId) {
  const [row] = await db
    .select()
    .from(swipes)
    .where(and(eq(swipes.userId, userId), eq(swipes.jobId, jobId)))
    .limit(1);
  return row ?? null;
}

/**
 * Idempotent by design: a second swipe on the same (userId, jobId) returns
 * the existing row instead of inserting a duplicate — this is what makes a
 * re-clicked digest link ("monouso" in practice) safe to click twice.
 *
 * A right/up swipe also tracks the job as an application (roadmap Fase 4.2:
 * "Swipe destra = Mi interessa -> entra nella coda di preparazione").
 * Centralized here — not in each caller — so every client that can produce a
 * swipe gets the same outcome for the same gesture: this app's own
 * `POST /swipes`, and the digest's one-click link (`mail/actions-routes.mjs`).
 * Previously this lived only in swipe-web's frontend, which meant liking a
 * job from the digest email created a swipe but never an application — see
 * server/DECISIONS.md D5 for the inconsistency this closes.
 *
 * Runs only on the first insert, never on the idempotent-return path above: a
 * swipe's direction never changes after the fact, so if an application was
 * going to be created for it, it already was, the first time.
 *
 * @returns {Promise<object>} the swipe row, plus `application` when one was
 *   just created (right/up only — never present on left/save or on a repeat
 *   call for an existing swipe).
 */
export async function createSwipe({ userId, jobId, direction, reason }) {
  const existing = await getSwipeByUserAndJob(userId, jobId);
  if (existing) return existing;

  const [row] = await db.insert(swipes).values({ userId, jobId, direction, reason: reason ?? null }).returning();

  if (row && (direction === 'right' || direction === 'up')) {
    const evaluation = await getEvaluationByUserAndJob(userId, jobId);
    const { row: application } = await createApplication(userId, { jobId, evaluationId: evaluation?.id ?? null });
    return { ...row, application };
  }

  return row;
}

export async function listSwipes(userId) {
  return db.select().from(swipes).where(eq(swipes.userId, userId)).orderBy(desc(swipes.createdAt));
}
