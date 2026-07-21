import { classifyReply, matchCandidates } from '../../../../reply-matcher.mjs';
import { fetchRecentMessages } from './gmail-client.mjs';
import { hasIngestedMessage, recordEmailEvent } from '../email-events/repo.mjs';
import { listApplicationsWithJobs } from '../applications/repo.mjs';

/**
 * Fetches, classifies, and records recent Gmail replies for one user, and —
 * now that modules/applications exists (Fase 8) — matches each one to a
 * tracked application when reply-matcher.mjs's matchCandidates() finds an
 * unambiguous one.
 *
 * matchCandidates() was written for the CLI's tracker-row shape
 * (num/company/role/notes); `num` doubles as this application's real uuid
 * here, so a match's `application_num` can be written straight into
 * email_events.applicationId with no second lookup. followups is passed as
 * `[]` — this server has no data/follow-ups.md equivalent yet, so the
 * "contact email domain" signal in getAppDomains() never fires; company-name,
 * role-title, and company-domain-guess signals still do.
 *
 * @param {string} userId
 * @returns {Promise<{fetched: number, ingested: number, skippedDuplicate: number, matched: number}>}
 */
export async function ingestGmailReplies(userId) {
  const messages = await fetchRecentMessages(userId);

  const newMessages = [];
  let skippedDuplicate = 0;
  for (const message of messages) {
    if (await hasIngestedMessage(userId, message.id)) {
      skippedDuplicate += 1;
      continue;
    }
    newMessages.push(message);
  }

  const tracked = await listApplicationsWithJobs(userId);
  const apps = tracked.map(({ application, job }) => ({
    num: application.id,
    company: job.company,
    role: job.title,
    notes: application.notes || '',
  }));

  const candidates = newMessages.map((message) => ({
    message_id: message.id,
    from: message.from,
    subject: message.subject,
    body_snippet: message.snippet,
    signal: null,
  }));
  const matchByMessageId = new Map(
    matchCandidates(candidates, apps, []).map((m) => [m.message_id, m]),
  );

  let ingested = 0;
  let matched = 0;

  for (const message of newMessages) {
    const classification = classifyReply({
      from: message.from,
      subject: message.subject,
      body_snippet: message.snippet,
      signal: null,
    });

    // application_num is null on "ambiguous" or "no-match" — only an
    // unambiguous single best match earns an applicationId (see
    // reply-matcher.mjs's matchCandidates: it already decided ambiguity for
    // us, this doesn't add a second, stricter threshold on top).
    const applicationId = matchByMessageId.get(message.id)?.application_num ?? null;
    if (applicationId) matched += 1;

    await recordEmailEvent({
      userId,
      direction: 'inbound',
      kind: 'reply',
      applicationId,
      subject: message.subject,
      body: message.snippet,
      classifiedAs: classification.type,
      externalMessageId: message.id,
    });
    ingested += 1;
  }

  return { fetched: messages.length, ingested, skippedDuplicate, matched };
}
