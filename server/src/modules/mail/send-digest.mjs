import { eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { users } from '../../db/schema.mjs';
import { config } from '../../config.mjs';
import { listTopEvaluations } from '../evaluate/evaluations-repo.mjs';
import { listApplicationsAwaitingFollowup } from '../applications/repo.mjs';
import { getLastDigestSentAt, listMatchedRepliesSince, recordEmailEvent } from '../email-events/repo.mjs';
import { renderDigestHtml } from './digest-template.mjs';
import { sendEmail } from './resend-client.mjs';

/**
 * Sends today's digest to one user, if they have anything worth seeing:
 * new evaluations (roadmap Fase 2/3), applications awaiting a follow-up
 * nudge, and Gmail replies matched to a tracked application since the last
 * digest (both Fase 8 content, unblocked by modules/applications — see
 * server/README.md). Called from the per-user pipeline
 * (run-user-pipeline.mjs) after evaluation, gated on the same
 * user.digestEnabled flag that gates the scheduler itself.
 *
 * @param {string} userId
 * @returns {Promise<{sent: boolean, reason?: string, entryCount?: number, followupCount?: number, replyCount?: number}>}
 */
export async function sendDailyDigest(userId) {
  const [user] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return { sent: false, reason: 'user not found' };

  const entries = await listTopEvaluations(userId, { limit: config.mail.digestLimit });
  const followups = await listApplicationsAwaitingFollowup(userId, { days: config.mail.followupDueDays });

  const lastDigestSentAt = await getLastDigestSentAt(userId);
  const repliesSince = lastDigestSentAt ?? new Date(Date.now() - config.mail.replyLookbackDays * 24 * 60 * 60 * 1000);
  const replies = await listMatchedRepliesSince(userId, repliesSince);

  if (entries.length === 0 && followups.length === 0 && replies.length === 0) {
    return { sent: false, reason: 'nothing new to show' };
  }

  const html = await renderDigestHtml(user, { entries, followups, replies });

  const subjectParts = [];
  if (entries.length > 0) subjectParts.push(`${entries.length} nuove offerte`);
  if (followups.length > 0) subjectParts.push(`${followups.length} follow-up in scadenza`);
  if (replies.length > 0) subjectParts.push(`${replies.length} risposte ricevute`);
  const subject = `${subjectParts.join(' · ')} — career-ops`;

  await sendEmail({ to: user.email, subject, html });
  await recordEmailEvent({ userId, direction: 'outbound', kind: 'digest', subject, body: html });

  return { sent: true, entryCount: entries.length, followupCount: followups.length, replyCount: replies.length };
}
