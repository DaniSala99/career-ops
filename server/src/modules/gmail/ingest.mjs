import { classifyReply } from '../../../../reply-matcher.mjs';
import { fetchRecentMessages } from './gmail-client.mjs';
import { hasIngestedMessage, recordEmailEvent } from '../email-events/repo.mjs';

/**
 * Fetches, classifies, and records recent Gmail replies for one user.
 * applicationId always stays null: matching a reply to a tracked application
 * needs the `applications` table populated via an API, which doesn't exist
 * in this server yet (that's Fase 8 territory) — see server/README.md's
 * modules/gmail section for the full explanation. This still delivers the
 * classification half of reply-watch.mjs's value (Interview/Rejected/Offer/
 * Unknown), just not the tracker-matching half.
 *
 * @param {string} userId
 * @returns {Promise<{fetched: number, ingested: number, skippedDuplicate: number}>}
 */
export async function ingestGmailReplies(userId) {
  const messages = await fetchRecentMessages(userId);

  let ingested = 0;
  let skippedDuplicate = 0;

  for (const message of messages) {
    if (await hasIngestedMessage(userId, message.id)) {
      skippedDuplicate += 1;
      continue;
    }

    const classification = classifyReply({
      from: message.from,
      subject: message.subject,
      body_snippet: message.snippet,
      signal: null,
    });

    await recordEmailEvent({
      userId,
      direction: 'inbound',
      kind: 'reply',
      applicationId: null,
      subject: message.subject,
      body: message.snippet,
      classifiedAs: classification.type,
      externalMessageId: message.id,
    });
    ingested += 1;
  }

  return { fetched: messages.length, ingested, skippedDuplicate };
}
