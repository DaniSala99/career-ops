import { skillMentionedInText } from '../../../../jd-skill-gap.mjs';

/**
 * The automated test the roadmap calls for (Fase 6.4): "un test automatico
 * sul diff: nessuna skill nel CV tailorizzato che non sia nel canonico."
 * Reuses jd-skill-gap.mjs's skillMentionedInText unchanged — the same
 * function that classified a skill as `gap` (present in the JD, absent from
 * the canonical CV) now checks whether the MODEL'S OWN OUTPUT introduced it
 * anyway. A prompt instruction (prompt.mjs) is a request, not a guarantee;
 * this is the actual enforcement.
 *
 * Deliberately checks the whole tailored text, not just a "Skills" section —
 * a fabricated claim could just as easily show up woven into an experience
 * bullet as listed as a bare skill name.
 *
 * @param {string} tailoredMarkdown
 * @param {string[]} gapSkills - skillGaps.gap from classifySkillGaps
 * @returns {{ok: boolean, violations: string[]}}
 */
export function checkNoFabrication(tailoredMarkdown, gapSkills) {
  const violations = gapSkills.filter((skill) => skillMentionedInText(skill, tailoredMarkdown));
  return { ok: violations.length === 0, violations };
}
