import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { hasMessages, createMessage } from './repo.mjs';

// Mirrors swipe-web/src/lib/report.ts's stripScoreSummary exactly (same
// regex) — the machine-readable trailer prompt.mjs asks the model to
// append isn't meant for a human reader, same reasoning as the client-side
// tap-to-flip view.
function stripScoreSummary(reportMarkdown) {
  return reportMarkdown.replace(/---SCORE_SUMMARY---[\s\S]*?---END_SUMMARY---/, '').trim();
}

/**
 * Seeds an application's chat with a single opening assistant message —
 * ZERO additional LLM cost, reusing the evaluation report already produced
 * by the daily pipeline (modules/evaluate) rather than generating a fresh
 * "explain the company and role" summary. This is the literal roadmap ask
 * ("viene data una spiegazione sia dell'azienda che della posizione") at no
 * marginal cost; CV/cover-letter generation from within the chat stays a
 * deliberate action (chat/routes.mjs's /regenerate-cv, /regenerate-cover-letter)
 * — the user confirmed this split explicitly (D9, server/DECISIONS.md) over
 * the roadmap's literal "auto-generate on every like" framing, since that
 * would mean two uncapped premium LLM calls on every single right-swipe.
 *
 * Idempotent: does nothing if the chat already has messages (same "check
 * first" pattern as apply-analysis/trigger.mjs) — never overwrites an
 * ongoing conversation, including on a re-triggered/duplicate call.
 */
export async function seedChatIfEmpty(userId, applicationId, jobId) {
  if (await hasMessages(userId, applicationId)) return;

  const [evaluation, job] = await Promise.all([
    getEvaluationByUserAndJob(userId, jobId),
    getJobById(jobId),
  ]);

  const company = job?.company ?? 'questa azienda';
  const role = job?.title ?? 'questo ruolo';

  const intro = evaluation
    ? `Ciao! Ecco cosa so su **${company}** e sul ruolo di **${role}** (score ${evaluation.score}/5):\n\n${stripScoreSummary(evaluation.reportMarkdown ?? '')}`
    : `Ciao! Non ho ancora un report di valutazione per **${role}** presso **${company}**, ma sono qui per aiutarti con questa candidatura.`;

  const closing = '\n\nPosso generarti un CV o una cover letter su misura per questa candidatura (te lo chiedo prima di farlo — ha un costo reale), o rispondere a domande sull\'azienda o sul ruolo. Basta chiedere.';

  await createMessage(userId, applicationId, 'assistant', intro + closing);
}

/**
 * Fire-and-forget wrapper, same pattern as apply-analysis/trigger.mjs —
 * never awaited by the caller (swipes/repo.mjs's createSwipe), so a
 * chat-seed failure can never slow down or break a swipe's own response.
 */
export function triggerChatSeed(userId, applicationId, jobId) {
  seedChatIfEmpty(userId, applicationId, jobId).catch((err) => {
    console.error('[chat] seed failed', { userId, applicationId, jobId, error: err.message });
  });
}
