import { eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { users } from '../../db/schema.mjs';
import { config } from '../../config.mjs';
import { listTopEvaluations } from '../evaluate/evaluations-repo.mjs';
import { renderDigestHtml } from './digest-template.mjs';
import { sendEmail } from './resend-client.mjs';
import { recordEmailEvent } from '../email-events/repo.mjs';

/**
 * Sends today's digest to one user, if they have anything worth seeing.
 * Called from the per-user pipeline (run-user-pipeline.mjs) after evaluation,
 * gated on the same user.digestEnabled flag that gates the scheduler itself.
 *
 * @param {string} userId
 * @returns {Promise<{sent: boolean, reason?: string, entryCount?: number}>}
 */
export async function sendDailyDigest(userId) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return { sent: false, reason: 'user not found' };

  const entries = await listTopEvaluations(userId, { limit: config.mail.digestLimit });
  if (entries.length === 0) {
    return { sent: false, reason: 'no new evaluations to show' };
  }

  const html = await renderDigestHtml(user, entries);
  const subject = `${entries.length} nuove offerte per te oggi`;

  await sendEmail({ to: user.email, subject, html });
  await recordEmailEvent({ userId, direction: 'outbound', kind: 'digest', subject, body: html });

  return { sent: true, entryCount: entries.length };
}
