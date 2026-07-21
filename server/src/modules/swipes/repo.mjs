import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { swipes } from '../../db/schema.mjs';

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
 */
export async function createSwipe({ userId, jobId, direction, reason }) {
  const existing = await getSwipeByUserAndJob(userId, jobId);
  if (existing) return existing;

  const [row] = await db.insert(swipes).values({ userId, jobId, direction, reason: reason ?? null }).returning();
  return row;
}

export async function listSwipes(userId) {
  return db.select().from(swipes).where(eq(swipes.userId, userId)).orderBy(desc(swipes.createdAt));
}
