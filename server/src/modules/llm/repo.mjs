import { and, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { users, llmCredentials } from '../../db/schema.mjs';
import { encrypt, decrypt } from './crypto.mjs';

export async function getUserLlmProvider(userId) {
  const [row] = await db.select({ llmProvider: users.llmProvider }).from(users).where(eq(users.id, userId)).limit(1);
  return row?.llmProvider ?? 'anthropic_hosted';
}

export async function setUserLlmProvider(userId, provider) {
  await db.update(users).set({ llmProvider: provider, updatedAt: new Date() }).where(eq(users.id, userId));
}

/** Never returns the decrypted key — see getDecryptedCredential for that. */
export async function listCredentialSummaries(userId) {
  const rows = await db
    .select({
      provider: llmCredentials.provider,
      baseUrl: llmCredentials.baseUrl,
      economyModel: llmCredentials.economyModel,
      premiumModel: llmCredentials.premiumModel,
      hasApiKey: llmCredentials.encryptedApiKey,
      updatedAt: llmCredentials.updatedAt,
    })
    .from(llmCredentials)
    .where(eq(llmCredentials.userId, userId));
  return rows.map((r) => ({ ...r, hasApiKey: r.hasApiKey !== null }));
}

export async function getDecryptedCredential(userId, provider) {
  const [row] = await db
    .select()
    .from(llmCredentials)
    .where(and(eq(llmCredentials.userId, userId), eq(llmCredentials.provider, provider)))
    .limit(1);
  if (!row) return null;
  return { ...row, apiKey: row.encryptedApiKey ? decrypt(row.encryptedApiKey) : null };
}

/**
 * Upserts one provider's credential row — never logs/returns the plaintext
 * key (see listCredentialSummaries for the safe read shape). `apiKey`
 * omitted/undefined leaves an existing encrypted key untouched (so a user
 * can update just baseUrl/model names without re-pasting their key); pass
 * an explicit empty string to clear it (only valid for providers that can
 * run without one, e.g. a local Ollama endpoint).
 */
export async function upsertCredential(userId, provider, { apiKey, baseUrl, economyModel, premiumModel }) {
  const existing = await db
    .select({ id: llmCredentials.id, encryptedApiKey: llmCredentials.encryptedApiKey })
    .from(llmCredentials)
    .where(and(eq(llmCredentials.userId, userId), eq(llmCredentials.provider, provider)))
    .limit(1);

  const encryptedApiKey = apiKey === undefined
    ? existing[0]?.encryptedApiKey ?? null
    : (apiKey ? encrypt(apiKey) : null);

  if (existing[0]) {
    const [row] = await db
      .update(llmCredentials)
      .set({ encryptedApiKey, baseUrl, economyModel, premiumModel, updatedAt: new Date() })
      .where(eq(llmCredentials.id, existing[0].id))
      .returning();
    return row;
  }

  const [row] = await db
    .insert(llmCredentials)
    .values({ userId, provider, encryptedApiKey, baseUrl, economyModel, premiumModel })
    .returning();
  return row;
}

export async function deleteCredential(userId, provider) {
  await db.delete(llmCredentials).where(and(eq(llmCredentials.userId, userId), eq(llmCredentials.provider, provider)));
}
