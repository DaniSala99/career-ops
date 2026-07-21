export class MalformedReportError extends Error {
  constructor(reason) {
    super(`evaluate: malformed model report — ${reason}`);
    this.name = 'MalformedReportError';
  }
}

/**
 * Parses the ---SCORE_SUMMARY--- trailer produced per prompt.mjs's operating
 * rules, mirroring the regex block in ../../../../openai-eval.mjs. Throws
 * rather than falling back to a sentinel score: the economy->premium funnel
 * (run-evaluate.mjs) branches on `score`, so a silently-wrong number would
 * corrupt routing instead of surfacing the model's failure to follow format.
 *
 * @param {string} text - full model response text
 * @returns {{company: string, role: string, score: number, archetype: string, legitimacy: string}}
 */
export function parseScoreSummary(text) {
  const match = text.match(/---SCORE_SUMMARY---\s*([\s\S]*?)---END_SUMMARY---/);
  if (!match) {
    throw new MalformedReportError('no ---SCORE_SUMMARY---...---END_SUMMARY--- block found in model output');
  }

  const block = match[1];
  const extract = (key) => {
    const m = block.match(new RegExp(`${key}:\\s*(.+)`));
    return m ? m[1].trim() : null;
  };

  const scoreRaw = extract('SCORE');
  const score = scoreRaw === null ? NaN : Number(scoreRaw);
  if (!Number.isFinite(score)) {
    throw new MalformedReportError(`SCORE field is missing or non-numeric (got "${scoreRaw}")`);
  }

  return {
    company: extract('COMPANY') ?? 'Unknown',
    role: extract('ROLE') ?? 'Unknown',
    score,
    archetype: extract('ARCHETYPE') ?? 'Unknown',
    legitimacy: extract('LEGITIMACY') ?? 'Unknown',
  };
}
