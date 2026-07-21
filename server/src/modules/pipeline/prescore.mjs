import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { config } from '../../config.mjs';

/**
 * Zero-LLM pre-score gate (roadmap Fase 2 step 1): does this JD's extracted
 * skill list plausibly match the user's CV, before spending any LLM tokens?
 * Reuses jd-skill-gap.mjs's pure classification functions (not its CLI/file
 * I/O). Deliberately lenient — the extractor is conservative by its own
 * docstring (under-extracting is expected), so a low ratio shouldn't
 * false-negative a real match; zero extracted skills passes through rather
 * than being excluded, for the same reason.
 *
 * @param {string} jdText
 * @param {string} cvMarkdown
 * @returns {boolean}
 */
export function passesZeroLlmPrescore(jdText, cvMarkdown) {
  const jdSkills = extractJdSkills(jdText);
  if (jdSkills.length === 0) return true;

  const { existing, supportedByResume } = classifySkillGaps(jdSkills, cvMarkdown);
  const matched = existing.length + supportedByResume.length;
  return matched / jdSkills.length >= config.pipeline.prescoreMinMatchRatio;
}
