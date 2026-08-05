import { eq, and } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { apolloCredentials, contactLookups } from '../../db/schema.mjs';
import { encrypt, decrypt } from '../llm/crypto.mjs';

/** Never returns the decrypted key — mirrors modules/llm/repo.mjs's listCredentialSummaries. */
export async function getApolloCredentialSummary(userId) {
  const [row] = await db
    .select({ encryptedApiKey: apolloCredentials.encryptedApiKey, updatedAt: apolloCredentials.updatedAt })
    .from(apolloCredentials)
    .where(eq(apolloCredentials.userId, userId))
    .limit(1);
  if (!row) return { hasApiKey: false, updatedAt: null };
  return { hasApiKey: row.encryptedApiKey !== null, updatedAt: row.updatedAt };
}

export async function getDecryptedApolloKey(userId) {
  const [row] = await db.select().from(apolloCredentials).where(eq(apolloCredentials.userId, userId)).limit(1);
  if (!row?.encryptedApiKey) return null;
  return decrypt(row.encryptedApiKey);
}

export async function upsertApolloCredential(userId, apiKey) {
  const encryptedApiKey = encrypt(apiKey);
  const [row] = await db
    .insert(apolloCredentials)
    .values({ userId, encryptedApiKey })
    .onConflictDoUpdate({ target: apolloCredentials.userId, set: { encryptedApiKey, updatedAt: new Date() } })
    .returning();
  return row;
}

export async function deleteApolloCredential(userId) {
  await db.delete(apolloCredentials).where(eq(apolloCredentials.userId, userId));
}

// ── contact_lookups ─────────────────────────────────────────────────────

export async function getContactLookup(userId, applicationId) {
  const [row] = await db
    .select()
    .from(contactLookups)
    .where(and(eq(contactLookups.userId, userId), eq(contactLookups.applicationId, applicationId)))
    .limit(1);
  return row ?? null;
}

/** Upsert-on-applicationId — re-running "Trova contatto" replaces the prior result (same pattern as apply_analyses's upsert-on-jobId, modules/apply-analysis/repo.mjs). */
export async function saveContactLookup(userId, applicationId, values) {
  const [row] = await db
    .insert(contactLookups)
    .values({ userId, applicationId, ...values })
    .onConflictDoUpdate({ target: contactLookups.applicationId, set: { ...values } })
    .returning();
  return row;
}
