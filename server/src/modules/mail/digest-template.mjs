import mjml2html from 'mjml';
import { config } from '../../config.mjs';
import { signSwipeToken } from './swipe-token.mjs';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function actionUrl(userId, jobId, direction) {
  const token = signSwipeToken({ userId, jobId, direction });
  return `${config.auth.baseUrl}/digest-actions/swipe?token=${encodeURIComponent(token)}`;
}

function daysSince(date) {
  return Math.floor((Date.now() - new Date(date).getTime()) / (24 * 60 * 60 * 1000));
}

// Fase 8 content — plain text, no one-click links: unlike the swipe actions
// above, "follow-up" and "reply" don't have a signed one-click action defined
// at the API layer yet (drafting/sending a follow-up email is still a gap,
// see server/README.md), so these sections are read-only for now.
function followupSection({ application, job }) {
  const title = escapeHtml(job.title);
  const company = escapeHtml(job.company);
  const applied = daysSince(application.appliedAt);

  return `
    <mj-section background-color="#fffbea" border-radius="8px" padding="12px">
      <mj-column>
        <mj-text font-size="14px" font-weight="bold">${company} — ${title}</mj-text>
        <mj-text font-size="13px" color="#555555">Candidatura inviata ${applied} giorni fa — considera un follow-up</mj-text>
      </mj-column>
    </mj-section>`;
}

function replySection({ event, job }) {
  const title = escapeHtml(job.title);
  const company = escapeHtml(job.company);
  const classification = escapeHtml(event.classifiedAs || 'Unknown');

  return `
    <mj-section background-color="#eaf4ff" border-radius="8px" padding="12px">
      <mj-column>
        <mj-text font-size="14px" font-weight="bold">${company} — ${title}</mj-text>
        <mj-text font-size="13px" color="#555555">Nuova risposta ricevuta — classificata come: ${classification}</mj-text>
      </mj-column>
    </mj-section>`;
}

function sectionHeading(text) {
  return `
    <mj-section>
      <mj-column>
        <mj-text font-size="16px" font-weight="bold" color="#2c3e50">${text}</mj-text>
      </mj-column>
    </mj-section>`;
}

function entrySection({ evaluation, job }, userId) {
  const title = escapeHtml(job.title);
  const company = escapeHtml(job.company);
  const location = escapeHtml(job.location || 'Location not specified');
  const legitimacy = escapeHtml(job.legitimacyTier || 'unverified');
  const interestedUrl = actionUrl(userId, job.id, 'right');
  const discardUrl = actionUrl(userId, job.id, 'left');

  return `
    <mj-section background-color="#ffffff" border-radius="8px" padding="16px">
      <mj-column>
        <mj-text font-size="16px" font-weight="bold">${title}</mj-text>
        <mj-text font-size="14px" color="#555555">${company} — ${location}</mj-text>
        <mj-text font-size="14px">Score: <strong>${evaluation.score}/5</strong> — Legittimità: ${legitimacy}</mj-text>
        <mj-button href="${escapeHtml(job.url)}" background-color="#2c3e50">Vedi l'offerta</mj-button>
        <mj-button href="${interestedUrl}" background-color="#27ae60">❤️ Mi interessa</mj-button>
        <mj-button href="${discardUrl}" background-color="#c0392b">✖️ Scarta</mj-button>
      </mj-column>
    </mj-section>`;
}

/**
 * Renders the daily digest. No "open in app" deep link — there's no swipe UI
 * yet (Fase 4) to open, and a dead link would be worse than omitting it.
 *
 * @param {{name: string}} user
 * @param {{entries: Array<{evaluation: object, job: object}>,
 *   followups?: Array<{application: object, job: object}>,
 *   replies?: Array<{event: object, application: object, job: object}>}} content
 * @returns {Promise<string>} HTML
 */
export async function renderDigestHtml(user, { entries, followups = [], replies = [] }) {
  const mjml = `
<mjml>
  <mj-body background-color="#f4f4f4">
    <mj-section>
      <mj-column>
        <mj-text font-size="20px" font-weight="bold">Ciao ${escapeHtml(user.name)}, ecco gli aggiornamenti di oggi</mj-text>
      </mj-column>
    </mj-section>
    ${replies.length > 0 ? sectionHeading('Risposte ricevute') : ''}
    ${replies.map((entry) => replySection(entry)).join('\n')}
    ${followups.length > 0 ? sectionHeading('Follow-up in scadenza') : ''}
    ${followups.map((entry) => followupSection(entry)).join('\n')}
    ${entries.length > 0 ? sectionHeading('Nuove offerte') : ''}
    ${entries.map((entry) => entrySection(entry, user.id)).join('\n')}
  </mj-body>
</mjml>`;

  // mjml's default export is async as of v5 (returns a Promise), unlike the
  // synchronous v4 API — confirmed live rather than assumed, see commit notes.
  const { html, errors } = await mjml2html(mjml);
  if (errors.length > 0) {
    throw new Error(`digest template render failed: ${errors.map((e) => e.message).join('; ')}`);
  }
  return html;
}
