import { and, desc, eq, gte } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { emailEvents, applications, jobs } from '../../db/schema.mjs';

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

/**
 * When this user's last digest was sent, or null if they've never had one —
 * the digest's "replies since last time" window (send-digest.mjs) anchors on
 * this instead of a fixed lookback so nothing is shown twice across runs.
 *
 * @param {string} userId
 * @returns {Promise<Date|null>}
 */
export async function getLastDigestSentAt(userId) {
  const [row] = await db
    .select({ createdAt: emailEvents.createdAt })
    .from(emailEvents)
    .where(and(
      eq(emailEvents.userId, userId),
      eq(emailEvents.direction, 'outbound'),
      eq(emailEvents.kind, 'digest'),
    ))
    .orderBy(desc(emailEvents.createdAt))
    .limit(1);
  return row?.createdAt ?? null;
}

/**
 * Inbound replies matched to a tracked application (modules/gmail/ingest.mjs
 * sets applicationId, Fase 8) since a given timestamp, joined with the
 * application's job for display (company/title) — the digest's "risposte
 * ricevute" content. Unmatched replies (applicationId null) are deliberately
 * excluded here: without a company/role to show, listing them in the digest
 * would be a raw "from: X" line with nothing to act on.
 *
 * @param {string} userId
 * @param {Date} since
 */
export async function listMatchedRepliesSince(userId, since) {
  return db
    .select({ event: emailEvents, application: applications, job: jobs })
    .from(emailEvents)
    .innerJoin(applications, eq(emailEvents.applicationId, applications.id))
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .where(and(
      eq(emailEvents.userId, userId),
      eq(emailEvents.direction, 'inbound'),
      eq(emailEvents.kind, 'reply'),
      gte(emailEvents.createdAt, since),
    ))
    .orderBy(desc(emailEvents.createdAt));
}
