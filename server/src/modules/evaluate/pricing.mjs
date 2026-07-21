// Pricing table, $ per million tokens. Sourced from the claude-api skill's
// cached model catalog (checked 2026-07-21). Sonnet 5 carries an
// introductory rate through 2026-08-31 — after that date this table is
// stale and must be updated to the standard $3/$15 rate; left as a known,
// dated TODO rather than silently drifting.
const PRICING_USD_PER_MTOK = {
  'claude-haiku-4-5-20251001': { input: 1, output: 5 },
  'claude-haiku-4-5': { input: 1, output: 5 },
  'claude-sonnet-5': { input: 2, output: 10 }, // introductory rate, expires 2026-08-31
};

/**
 * Estimates the USD cost of a single model call. Returns null for an
 * unmapped model id rather than guessing — an honest NULL in
 * evaluations.cost_usd beats a silently wrong number.
 *
 * @param {string} model
 * @param {{inputTokens: number, outputTokens: number}} usage
 * @returns {number | null}
 */
export function estimateCostUsd(model, usage) {
  const rate = PRICING_USD_PER_MTOK[model];
  if (!rate) return null;
  return (usage.inputTokens / 1_000_000) * rate.input + (usage.outputTokens / 1_000_000) * rate.output;
}
