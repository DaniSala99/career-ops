import { config } from '../../config.mjs';
import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { getCanonicalCv } from '../evaluate/documents-repo.mjs';
import { callModel } from '../evaluate/anthropic-client.mjs';
import { estimateCostUsd } from '../evaluate/pricing.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { buildTailorPrompt } from './prompt.mjs';
import { checkNoFabrication } from './guardrail.mjs';
import { createTailoredDocument } from './documents-repo.mjs';

const MIN_JD_LENGTH = 200; // same threshold/reasoning as evaluate/run-evaluate.mjs

export class ApplicationNotFoundError extends Error {
  constructor(applicationId) {
    super(`application not found: ${applicationId}`);
    this.name = 'ApplicationNotFoundError';
  }
}

export class InsufficientJdError extends Error {
  constructor(jobId, length) {
    super(`job ${jobId} has no usable job description (${length} chars; need >= ${MIN_JD_LENGTH}) — most scan providers return metadata only (see server/README.md's modules/scan section)`);
    this.name = 'InsufficientJdError';
  }
}

/**
 * Thrown when the model's own output failed guardrail.mjs's fabrication
 * check — the document is NEVER saved in this case (roadmap Fase 6.4's
 * "never fabricate" rule is a hard stop, not a warning label attached to bad
 * content). The caller gets the specific violating skills back so a human
 * can see exactly what was rejected and why.
 */
export class FabricationGuardrailError extends Error {
  constructor(violations) {
    super(`tailored CV introduced skill(s) not present in the canonical CV or JD-gap-classified as missing: ${violations.join(', ')} — rejected, not saved`);
    this.name = 'FabricationGuardrailError';
    this.violations = violations;
  }
}

/**
 * Tailors the user's canonical CV to a specific tracked application (roadmap
 * Fase 6: "un canonico, tre render" — this produces the canonical-format
 * tailored MARKDOWN only; LaTeX/HTML/PDF rendering of it is a separate,
 * not-yet-built step, see server/README.md). Always uses the premium model
 * (config.llm.premiumModel) — unlike evaluate's bulk economy->premium funnel
 * over every scanned job, this only runs once per application a user
 * actually liked, a fundamentally lower-volume, higher-stakes action where
 * document quality matters more than the marginal cost difference.
 *
 * @param {string} userId
 * @param {string} applicationId
 * @returns {Promise<object>} the persisted tailored document row, plus usage/cost
 */
export async function tailorCvForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  // application.jobId is a FK to jobs — a missing job here would be a data
  // integrity bug, not a normal user-facing 404 path, but guard anyway
  // rather than let a null crash deeper in string interpolation.
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const cv = await getCanonicalCv(userId);

  const jdSkills = extractJdSkills(jdText);
  const skillGaps = classifySkillGaps(jdSkills, cv.content);

  const { systemPrompt, userMessage } = buildTailorPrompt({
    cvMarkdown: cv.content,
    jdText,
    company: job.company,
    role: job.title,
    skillGaps,
  });

  const model = config.llm.premiumModel;
  const result = await callModel({ model, systemPrompt, userMessage, tier: 'premium' });

  const guardrail = checkNoFabrication(result.text, skillGaps.gap);
  if (!guardrail.ok) {
    throw new FabricationGuardrailError(guardrail.violations);
  }

  const document = await createTailoredDocument(userId, applicationId, {
    kind: 'cv',
    format: 'markdown',
    content: result.text,
  });

  return {
    ...document,
    model,
    costUsd: estimateCostUsd(model, result.usage),
    skillGaps,
  };
}
