import { config } from '../../config.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { getCanonicalCv } from './documents-repo.mjs';
import { upsertEvaluation } from './evaluations-repo.mjs';
import { buildSystemPrompt } from './prompt.mjs';
import { callModel } from '../llm/call-model.mjs';
import { parseScoreSummary } from './parse-summary.mjs';
import { estimateCostUsd } from './pricing.mjs';

const MIN_JD_LENGTH = 200;

export class JobNotFoundError extends Error {
  constructor(jobId) {
    super(`job not found: ${jobId}`);
    this.name = 'JobNotFoundError';
  }
}

export class InsufficientJdError extends Error {
  constructor(jobId, length) {
    super(`job ${jobId} has no usable job description (${length} chars; need >= ${MIN_JD_LENGTH}) — most scan providers return metadata only, not the full JD body (see server/README.md). Pass jdText explicitly to override.`);
    this.name = 'InsufficientJdError';
  }
}

/**
 * Evaluates one job against a user's canonical CV using the economy->premium
 * funnel from DECISIONS.md D4: Haiku 4.5 always runs first; Sonnet 5 runs a
 * second pass, and becomes the final result, only when the economy score
 * clears config.llm.premiumScoreThreshold. This mirrors modes/oferta.md's
 * scoring methodology via the same prompt/parse pattern proven in
 * ../../../../openai-eval.mjs.
 *
 * @param {string} userId
 * @param {string} jobId
 * @param {{jdText?: string}} [options] - jdText overrides job.descriptionRaw
 * @returns {Promise<object>} the persisted evaluation row, plus the parsed summary
 */
export async function evaluateJobForUser(userId, jobId, { jdText } = {}) {
  const job = await getJobById(jobId);
  if (!job) throw new JobNotFoundError(jobId);

  const cv = await getCanonicalCv(userId);

  const effectiveJdText = (jdText ?? job.descriptionRaw ?? '').trim();
  if (effectiveJdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(jobId, effectiveJdText.length);
  }

  const systemPrompt = buildSystemPrompt(cv.content);
  const userMessage = `JOB DESCRIPTION TO EVALUATE:\n\n${effectiveJdText}`;

  const economyResult = await callModel({
    userId,
    systemPrompt,
    userMessage,
    tier: 'economy',
  });
  const economySummary = parseScoreSummary(economyResult.text);
  const economyCost = estimateCostUsd(economyResult.model, economyResult.usage);

  let finalText = economyResult.text;
  let finalSummary = economySummary;
  let finalModel = economyResult.model;
  let finalTier = 'economy';
  let totalCost = economyCost;

  if (economySummary.score >= config.llm.premiumScoreThreshold) {
    const premiumResult = await callModel({
      userId,
      systemPrompt,
      userMessage,
      tier: 'premium',
    });
    const premiumSummary = parseScoreSummary(premiumResult.text);
    const premiumCost = estimateCostUsd(premiumResult.model, premiumResult.usage);

    finalText = premiumResult.text;
    finalSummary = premiumSummary;
    finalModel = premiumResult.model;
    finalTier = 'premium';
    totalCost = economyCost === null || premiumCost === null ? null : economyCost + premiumCost;
  }

  const row = await upsertEvaluation({
    userId,
    jobId,
    score: finalSummary.score,
    reportMarkdown: finalText,
    model: finalModel,
    tier: finalTier,
    costUsd: totalCost,
  });

  return { ...row, summary: finalSummary };
}
