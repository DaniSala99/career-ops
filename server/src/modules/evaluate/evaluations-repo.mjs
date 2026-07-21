import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { evaluations, jobs, swipes } from '../../db/schema.mjs';

/**
 * Inserts or overwrites the (userId, jobId) evaluation row — re-evaluating a
 * job replaces the prior report rather than erroring, matching the table's
 * evaluations_user_job_unique constraint.
 *
 * @param {{userId: string, jobId: string, score: number, scoreBreakdown?: object,
 *   reportMarkdown: string, model: string, tier: 'economy'|'premium', costUsd: number|null}} evaluation
 * @returns {Promise<object>} the upserted row
 */
export async function upsertEvaluation(evaluation) {
  const values = {
    userId: evaluation.userId,
    jobId: evaluation.jobId,
    score: String(evaluation.score),
    scoreBreakdown: evaluation.scoreBreakdown ?? null,
    reportMarkdown: evaluation.reportMarkdown,
    model: evaluation.model,
    tier: evaluation.tier,
    costUsd: evaluation.costUsd === null || evaluation.costUsd === undefined ? null : String(evaluation.costUsd),
  };

  const [row] = await db
    .insert(evaluations)
    .values(values)
    .onConflictDoUpdate({
      target: [evaluations.userId, evaluations.jobId],
      set: values,
    })
    .returning();
  return row;
}

export async function getEvaluationByUserAndJob(userId, jobId) {
  const [row] = await db
    .select()
    .from(evaluations)
    .where(and(eq(evaluations.userId, userId), eq(evaluations.jobId, jobId)))
    .limit(1);
  return row ?? null;
}

/**
 * Today's ranking (roadmap Fase 2 step 4): this user's evaluations, highest
 * score first, excluding anything already swiped — a LEFT JOIN against
 * `swipes` (empty today, since there's no swipe-recording route yet; this
 * keeps the query correct once Fase 4 adds one, at zero cost now) rather
 * than a new persisted "today's queue" table with no reader/writer yet.
 *
 * @param {string} userId
 * @param {{limit?: number}} [options]
 * @returns {Promise<Array<{evaluation: object, job: object}>>}
 */
export async function listTopEvaluations(userId, { limit = 10 } = {}) {
  return db
    .select({ evaluation: evaluations, job: jobs })
    .from(evaluations)
    .innerJoin(jobs, eq(evaluations.jobId, jobs.id))
    .leftJoin(swipes, and(eq(swipes.userId, evaluations.userId), eq(swipes.jobId, evaluations.jobId)))
    .where(and(eq(evaluations.userId, userId), isNull(swipes.id)))
    .orderBy(desc(evaluations.score))
    .limit(limit);
}
