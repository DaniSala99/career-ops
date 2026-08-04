import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { getCanonicalCv } from '../evaluate/documents-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { estimateCostUsd } from '../evaluate/pricing.mjs';
import { getApplyAnalysis } from '../apply-analysis/repo.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { buildApplyEmailPrompt, parseEmailDraft } from './apply-email-prompt.mjs';
import { checkNoFabrication } from './guardrail.mjs';
import { createDocument } from './documents-repo.mjs';
import { ApplicationNotFoundError, InsufficientJdError } from './errors.mjs';

const MIN_JD_LENGTH = 200; // same threshold as run-cv-tailor.mjs / run-cover-letter-tailor.mjs

/** Same shape as run-cv-tailor.mjs's/run-cover-letter-tailor.mjs's — each tailoring module defines its own so `instanceof` never crosses modules. */
export class FabricationGuardrailError extends Error {
  constructor(violations) {
    super(`drafted email introduced skill(s) not present in the canonical CV or JD-gap-classified as missing: ${violations.join(', ')} — rejected, not saved`);
    this.name = 'FabricationGuardrailError';
    this.violations = violations;
  }
}

/**
 * Thrown when this application's Fase 5 verdict isn't 'email' (no known
 * mailto/JD-address signal) — drafting an application email only makes
 * sense when that's the actual apply channel (D7.4, server/DECISIONS.md).
 * Distinct from ApplicationNotFoundError: the application and job both
 * exist, the analysis just doesn't call for an email draft.
 */
export class NotAnEmailApplicationError extends Error {
  constructor(jobId) {
    super(`job ${jobId} is not classified as an email application (run POST /apply-analysis/:jobId first, or its verdict is auto/assisted/manual) — no recipient address known`);
    this.name = 'NotAnEmailApplicationError';
  }
}

/**
 * Drafts an application email for a tracked application whose Fase 5
 * verdict is 'email' — a deliberately simplified port of modes/email.md's
 * hr_application variant (see apply-email-prompt.mjs for why the other four
 * variants aren't replicated). Same guardrail/premium-model/single-shot
 * pattern as tailorCvForApplication and generateCoverLetterForApplication.
 *
 * @param {string} userId
 * @param {string} applicationId
 * @returns {Promise<object>} the persisted document row (content = "Subject: ...\n\n{body}"),
 *   plus parsed {subject, body}, recipientEmail, usage/cost
 */
export async function generateApplyEmailForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const analysis = await getApplyAnalysis(job.id);
  const recipientEmail = analysis?.mode === 'email' ? analysis.formInventory?.applyEmail : null;
  if (!recipientEmail) throw new NotAnEmailApplicationError(job.id);

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const cv = await getCanonicalCv(userId);

  const jdSkills = extractJdSkills(jdText);
  const skillGaps = classifySkillGaps(jdSkills, cv.content);

  const { systemPrompt, userMessage } = buildApplyEmailPrompt({
    cvMarkdown: cv.content,
    jdText,
    company: job.company,
    role: job.title,
    skillGaps,
    recipientEmail,
  });

  const result = await callModel({ userId, systemPrompt, userMessage, tier: 'premium' });

  const guardrail = checkNoFabrication(result.text, skillGaps.gap);
  if (!guardrail.ok) {
    throw new FabricationGuardrailError(guardrail.violations);
  }

  const document = await createDocument(userId, {
    applicationId,
    kind: 'application_email',
    format: 'markdown',
    content: result.text,
  });

  const { subject, body } = parseEmailDraft(result.text);

  return {
    ...document,
    subject,
    body,
    recipientEmail,
    model: result.model,
    costUsd: estimateCostUsd(result.model, result.usage),
    skillGaps,
  };
}
