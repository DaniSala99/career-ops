import { avg, count, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { applications, evaluations, swipes } from '../../db/schema.mjs';

/**
 * The DB-backed equivalent of stats.mjs/analyze-patterns.mjs for a single
 * user (roadmap Fase 4's Analytics screen) — not a port of those scripts
 * (they read data/applications.md + reports/*.md), a from-scratch aggregation
 * over the same underlying facts now that they live in Postgres. Three
 * independent GROUP BY queries rather than one: applications/evaluations/
 * swipes have no natural join key in common (an evaluation doesn't require a
 * swipe, a swipe doesn't require an application status beyond what
 * swipes/repo.mjs already stamps), so combining them in one query would mean
 * awkward LEFT JOINs multiplying rows instead of counting them cleanly.
 */
export async function getAnalyticsSummary(userId) {
  const [statusRows, swipeRows, evalAgg, tierRows] = await Promise.all([
    db
      .select({ status: applications.status, count: count() })
      .from(applications)
      .where(eq(applications.userId, userId))
      .groupBy(applications.status),
    db
      .select({ direction: swipes.direction, count: count() })
      .from(swipes)
      .where(eq(swipes.userId, userId))
      .groupBy(swipes.direction),
    db
      .select({ count: count(), avgScore: avg(evaluations.score) })
      .from(evaluations)
      .where(eq(evaluations.userId, userId)),
    db
      .select({ tier: evaluations.tier, count: count(), totalCostUsd: sql`coalesce(sum(${evaluations.costUsd}), 0)` })
      .from(evaluations)
      .where(eq(evaluations.userId, userId))
      .groupBy(evaluations.tier),
  ]);

  const byStatus = Object.fromEntries(statusRows.map((r) => [r.status, r.count]));
  const bySwipeDirection = Object.fromEntries(swipeRows.map((r) => [r.direction, r.count]));
  const byTier = Object.fromEntries(tierRows.map((r) => [r.tier, { count: r.count, totalCostUsd: Number(r.totalCostUsd) }]));

  return {
    applications: { byStatus, total: statusRows.reduce((sum, r) => sum + r.count, 0) },
    swipes: { byDirection: bySwipeDirection, total: swipeRows.reduce((sum, r) => sum + r.count, 0) },
    evaluations: {
      total: evalAgg[0]?.count ?? 0,
      avgScore: evalAgg[0]?.avgScore !== null && evalAgg[0]?.avgScore !== undefined ? Number(evalAgg[0].avgScore) : null,
      byTier,
    },
  };
}
