import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { emailEvents } from '../../db/schema.mjs';

/**
 * Shared by the digest (outbound) and Gmail ingestion (inbound) — one table,
 * one write path, per schema.mjs's email_events comment.
 *
 * @param {{userId: string, direction: 'outbound'|'inbound', kind: 'digest'|'reply'|'followup',
 *   applicationId?: string|null, subject?: string, body?: string, classifiedAs?: string,
 *   externalMessageId?: string|null}} event
 * @returns {Promise<object>} the inserted row
 */
export async function recordEmailEvent(event) {
  const [row] = await db
    .insert(emailEvents)
    .values({
      userId: event.userId,
      direction: event.direction,
      kind: event.kind,
      applicationId: event.applicationId ?? null,
      subject: event.subject ?? null,
      body: event.body ?? null,
      classifiedAs: event.classifiedAs ?? null,
      externalMessageId: event.externalMessageId ?? null,
    })
    .returning();
  return row;
}

/**
 * @param {string} userId
 * @param {string} externalMessageId
 * @returns {Promise<boolean>} true if this Gmail message was already ingested
 */
export async function hasIngestedMessage(userId, externalMessageId) {
  const [row] = await db
    .select({ id: emailEvents.id })
    .from(emailEvents)
    .where(and(eq(emailEvents.userId, userId), eq(emailEvents.externalMessageId, externalMessageId)))
    .limit(1);
  return Boolean(row);
}

export async function listEmailEvents(userId, { limit = 20 } = {}) {
  return db
    .select()
    .from(emailEvents)
    .where(eq(emailEvents.userId, userId))
    .orderBy(desc(emailEvents.createdAt))
    .limit(limit);
}
