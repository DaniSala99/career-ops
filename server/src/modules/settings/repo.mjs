import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { users } from '../../db/schema.mjs';

export async function getUser(userId) {
  const [row] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  return row ?? null;
}

export async function updateUser(userId, patch) {
  const [row] = await db
    .update(users)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(eq(users.id, userId))
    .returning();
  return row ?? null;
}
