import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { searchProfiles } from '../../db/schema.mjs';

export async function createSearchProfile(userId, values) {
  const [row] = await db.insert(searchProfiles).values({ userId, ...values }).returning();
  return row;
}

export async function listSearchProfiles(userId) {
  return db
    .select()
    .from(searchProfiles)
    .where(eq(searchProfiles.userId, userId))
    .orderBy(desc(searchProfiles.createdAt));
}

// Scoping every read/write to (id AND userId) — rather than checking
// existence and ownership separately — means a profile that exists but
// belongs to someone else 404s exactly like one that doesn't exist at all.
// Never leak cross-user existence (D1's "every per-user query filters by
// user_id", applied at the row level here).

export async function getSearchProfile(userId, id) {
  const [row] = await db
    .select()
    .from(searchProfiles)
    .where(and(eq(searchProfiles.id, id), eq(searchProfiles.userId, userId)))
    .limit(1);
  return row ?? null;
}

export async function updateSearchProfile(userId, id, patch) {
  const [row] = await db
    .update(searchProfiles)
    .set({ ...patch, updatedAt: sql`now()` })
    .where(and(eq(searchProfiles.id, id), eq(searchProfiles.userId, userId)))
    .returning();
  return row ?? null;
}

export async function deleteSearchProfile(userId, id) {
  const [row] = await db
    .delete(searchProfiles)
    .where(and(eq(searchProfiles.id, id), eq(searchProfiles.userId, userId)))
    .returning();
  return row ?? null;
}
