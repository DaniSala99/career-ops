import { auth } from '../../auth.mjs';
import { config } from '../../config.mjs';

const GMAIL_API = 'https://gmail.googleapis.com/gmail/v1/users/me';

function headerValue(headers, name) {
  return headers.find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || '';
}

/**
 * Fetches recent inbox messages for a user's linked Google account, as
 * {id, from, subject, snippet} — the shape modules/gmail/ingest.mjs maps into
 * reply-matcher.mjs's classifyReply() candidate format. Same Gmail REST
 * endpoints as ../../../../plugins/gmail/index.mjs (referenced, not copied —
 * that plugin is single-tenant/env-var-keyed; this is per-user, keyed off the
 * OAuth token stored in the `accounts` table via better-auth's account
 * linking, see auth.mjs's socialProviders.google).
 *
 * @param {string} userId
 * @returns {Promise<Array<{id: string, from: string, subject: string, snippet: string}>>}
 */
export async function fetchRecentMessages(userId) {
  const tokenResult = await auth.api.getAccessToken({ body: { userId, providerId: 'google' } });
  const accessToken = tokenResult?.accessToken;
  if (!accessToken) {
    throw new Error(`gmail: no linked Google account (or token refresh failed) for user ${userId}`);
  }
  const headers = { Authorization: `Bearer ${accessToken}` };

  const query = `in:inbox newer_than:${config.google.gmailLookbackDays}d`;
  const listUrl = `${GMAIL_API}/messages?q=${encodeURIComponent(query)}`;
  const listRes = await fetch(listUrl, { headers });
  if (!listRes.ok) {
    throw new Error(`gmail: list messages failed — HTTP ${listRes.status} ${await listRes.text()}`);
  }
  const listData = await listRes.json();
  const ids = (listData.messages || []).map((m) => m.id);

  const messages = [];
  for (const id of ids) {
    const msgRes = await fetch(`${GMAIL_API}/messages/${id}?format=full`, { headers });
    if (!msgRes.ok) {
      // Per-message resilience: one bad fetch is skipped, not fatal to the batch.
      continue;
    }
    const msg = await msgRes.json();
    const msgHeaders = msg.payload?.headers || [];
    messages.push({
      id: msg.id,
      from: headerValue(msgHeaders, 'From'),
      subject: headerValue(msgHeaders, 'Subject'),
      snippet: msg.snippet || '',
    });
  }
  return messages;
}
