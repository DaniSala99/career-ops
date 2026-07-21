// Strips the ---SCORE_SUMMARY---...---END_SUMMARY--- trailer that
// server/src/modules/evaluate/prompt.mjs asks the model to append (parsed by
// parse-summary.mjs server-side into evaluation.score/etc, already shown
// elsewhere on the card) — it's a machine-readable block, not meant for a
// human reading the report body, so the detail view hides it instead of
// re-parsing/duplicating it.
export function stripScoreSummary(reportMarkdown: string): string {
  return reportMarkdown.replace(/---SCORE_SUMMARY---[\s\S]*?---END_SUMMARY---/, '').trim();
}
