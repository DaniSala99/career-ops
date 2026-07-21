import { and, eq, gte, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { evaluations } from '../../db/schema.mjs';
import { config } from '../../config.mjs';

/**
 * Sum of evaluations.cost_usd for this user since the start of the current
 * UTC calendar day. A per-timezone day boundary would be more precise but
 * isn't worth the added complexity yet — documented simplification.
 *
 * @param {string} userId
 * @returns {Promise<number>}
 */
export async function getSpentTodayUsd(userId) {
  const startOfDayUtc = new Date();
  startOfDayUtc.setUTCHours(0, 0, 0, 0);

  const [row] = await db
    .select({ total: sql`coalesce(sum(${evaluations.costUsd}), 0)` })
    .from(evaluations)
    .where(and(eq(evaluations.userId, userId), gte(evaluations.createdAt, startOfDayUtc)));

  return Number(row?.total ?? 0);
}

/** @param {'economy'|'standard'|'premium'} spendTier */
export function getDailyBudgetUsd(spendTier) {
  return config.pipeline.dailyBudgetUsd[spendTier] ?? config.pipeline.dailyBudgetUsd.standard;
}
