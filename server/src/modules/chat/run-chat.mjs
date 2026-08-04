import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { getCanonicalCv } from '../evaluate/documents-repo.mjs';
import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { getLatestTailoredDocument } from '../tailor/documents-repo.mjs';
import { tailorCvForApplication } from '../tailor/run-cv-tailor.mjs';
import { tailorCoverLetterForApplication } from '../tailor/run-cover-letter-tailor.mjs';
import { ApplicationNotFoundError } from '../tailor/errors.mjs';
import { buildChatSystemPrompt } from './chat-prompt.mjs';
import { listMessages, createMessage } from './repo.mjs';

const CHAT_HISTORY_LIMIT = 20; // recent turns kept for context — a long-running chat doesn't need its whole history re-sent every call

/**
 * Sends a free-form user message and returns the assistant's reply — a
 * conversational Q&A layer, distinct from CV/cover-letter/apply-email
 * generation (which stay explicit actions, see regenerateCv/
 * regenerateCoverLetter below). Economy tier by default (unlike the
 * document-generation flows, which always use premium): a chat can run many
 * turns, and per-turn cost control matters more here than for a one-shot
 * document — same "imbuto economy->premium" cost philosophy as D4, applied
 * to a new kind of call.
 *
 * @param {string} userId
 * @param {string} applicationId
 * @param {string} messageText
 * @returns {Promise<object>} the persisted assistant message row
 */
export async function sendChatMessage(userId, applicationId, messageText) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const cv = await getCanonicalCv(userId); // throws CvNotFoundError if none — same as tailor/cover-letter

  const [evaluation, tailoredCv, coverLetter, priorMessages] = await Promise.all([
    getEvaluationByUserAndJob(userId, job.id),
    getLatestTailoredDocument(userId, applicationId, 'cv'),
    getLatestTailoredDocument(userId, applicationId, 'cover_letter'),
    listMessages(userId, applicationId),
  ]);

  const systemPrompt = buildChatSystemPrompt({
    cvMarkdown: cv.content,
    jdText: job.descriptionRaw ?? '',
    company: job.company,
    role: job.title,
    evaluationReport: evaluation?.reportMarkdown,
    tailoredCv: tailoredCv?.content,
    coverLetter: coverLetter?.content,
  });

  await createMessage(userId, applicationId, 'user', messageText);

  const history = priorMessages.slice(-CHAT_HISTORY_LIMIT).map((m) => ({ role: m.role, content: m.content }));

  const result = await callModel({
    userId,
    systemPrompt,
    userMessage: messageText,
    tier: 'economy',
    history,
  });

  return createMessage(userId, applicationId, 'assistant', result.text);
}

const CHAT_ACTION_NOTE = {
  cv: 'Ho rigenerato il CV su misura per questa candidatura. Puoi vederlo e scaricarlo dal Tracker.',
  coverLetter: 'Ho rigenerato la cover letter su misura per questa candidatura. Puoi vederla e scaricarla dal Tracker.',
};

/**
 * Regenerates the tailored CV from within the chat — a thin wrapper around
 * modules/tailor's own tailorCvForApplication (D8: in-place LaTeX patching,
 * same premium model, same guardrail), so the chat's "regenerate" action
 * and the Tracker's "Genera CV su misura" button always run the exact same
 * code path. Posts a confirmation assistant message into the chat so the
 * conversation reflects what happened.
 */
export async function regenerateCvViaChat(userId, applicationId) {
  const result = await tailorCvForApplication(userId, applicationId);
  const message = await createMessage(userId, applicationId, 'assistant', CHAT_ACTION_NOTE.cv);
  return { message, result };
}

/** Same pattern as regenerateCvViaChat, for the cover letter. */
export async function regenerateCoverLetterViaChat(userId, applicationId) {
  const result = await tailorCoverLetterForApplication(userId, applicationId);
  const message = await createMessage(userId, applicationId, 'assistant', CHAT_ACTION_NOTE.coverLetter);
  return { message, result };
}
