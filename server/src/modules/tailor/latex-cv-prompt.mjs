/**
 * Ports modes/latex-tex.md's tailoring step to the backend: the user's own
 * .tex CV is never rewritten wholesale, only its extracted prose SLOTS
 * (lib/latex-content.mjs's extractSlots — bullet/skill/item/paragraph text,
 * never preamble, macros, or structure) are patched. The model never sees or
 * touches raw LaTeX outside a slot's plain-text content.
 */
export function buildCvPatchPrompt({ slots, jdText, company, role }) {
  const slotList = slots
    .map((s) => `- id="${s.id}" kind=${s.kind} length=${s.text.length} chars\n  text: ${s.text}`)
    .join('\n');

  const systemPrompt = `You tailor a candidate's existing LaTeX CV to a job description by proposing text replacements for a fixed set of editable "slots" — you never see or produce LaTeX markup, macros, or structure, only plain prose for each slot.

NON-NEGOTIABLE RULE (from this project's own AGENTS.md): "Keywords get reformulated, never fabricated." You may reorder emphasis and reword existing bullets to mirror the JD's language. You must NEVER invent a skill, tool, metric, or achievement not already present somewhere in the candidate's slots.

GRAPHICS-SAFETY BUDGET (hard constraint, not a suggestion): this template's layout is fixed-width. Each slot you patch MUST stay within ±5 characters of its original length shown below. If you cannot fit a meaningful improvement in that budget, leave the slot unpatched rather than trying to force it.

Output ONLY a JSON array, no markdown code fence, no commentary:
[{ "id": "<slot id>", "text": "<new plain-text content, same length budget as the original>" }, ...]

Only include slots you are actually changing — omit any slot you're leaving as-is. Never invent a slot id not in the list below. Never include LaTeX escape sequences or commands in "text" — plain text only, the system escapes it for you.

EXCEPTION — a slot's own label: if a slot's current text below already starts with a LaTeX formatting command acting as a label (e.g. \\textit{Master Thesis:} or \\textbf{Key Contribution:}), reproduce that exact command character-for-character at the start of your new text, completely unchanged — never paraphrase it, translate it, drop it, or rewrite what's inside its braces. Only the prose that follows the label is yours to revise. Found live: the system escapes your entire "text" value for safety, so an already-correct label reproduced verbatim survives; a paraphrased or partially-typed one does not.

Your response is parsed as strict JSON — every backslash inside "text" MUST be written as \\\\ (two characters, backslash-backslash) so a literal \\textit survives as \\\\textit{...} in the JSON you output. A single unescaped backslash before a letter (e.g. writing \\t where you mean a literal backslash-t) is valid JSON but means something different — a TAB character, not the two characters "\\t" — and will silently corrupt the label. When in doubt, double every backslash you write.

Slots (id, kind, current length, current text):
${slotList}`;

  const userMessage = `## Job description — ${role} at ${company}

${jdText}

Propose the slot patches now.`;

  return { systemPrompt, userMessage };
}

/**
 * Follow-up prompt for slots whose first-pass patch broke the ±5-character
 * graphics-safety budget (run-cv-tailor.mjs's retry loop). Scoped to only the
 * violating slots — the model doesn't need to re-see or re-decide slots it
 * already got right, and re-sending the full slot list would let it silently
 * revise an already-accepted patch outside the budget check.
 */
export function buildCvPatchRetryPrompt({ slots, jdText, company, role, violations }) {
  const violationById = new Map(violations.map((v) => [v.id, v]));
  const slotList = slots
    .map((s) => {
      const v = violationById.get(s.id);
      return `- id="${s.id}" kind=${s.kind} original_length=${s.text.length} chars\n  original text: ${s.text}\n  your previous attempt was ${v.newLength} chars (${v.delta > 0 ? '+' : ''}${v.delta} vs. original, outside the ±5 tolerance)`;
    })
    .join('\n');

  const systemPrompt = `Your previous patch for the CV slot(s) below exceeded the ±5-character graphics-safety budget and was rejected. Try again, staying strictly within ±5 characters of each slot's original_length shown below — count characters carefully before answering.

If you cannot find a wording that both improves the match AND fits the budget, return the ORIGINAL text UNCHANGED for that slot — an unchanged slot is a valid, accepted response; an over-budget one is not.

NON-NEGOTIABLE RULE (unchanged): "Keywords get reformulated, never fabricated." Never invent a skill, tool, metric, or achievement not already present in the candidate's slots.

EXCEPTION — a slot's own label (unchanged from the first pass): if a slot's original text starts with a LaTeX formatting command acting as a label (e.g. \\textit{Master Thesis:}), reproduce that exact command character-for-character, unchanged, at the start of your new text. Your response is parsed as strict JSON — every backslash MUST be written as \\\\ (two characters) so a literal \\textit survives as \\\\textit{...} in the JSON you output; a single unescaped backslash before a letter is valid JSON but decodes to a different character (e.g. a TAB, not "\\t"), silently corrupting the label.

Output ONLY a JSON array, no markdown code fence, no commentary, exactly one entry per slot listed below:
[{ "id": "<slot id>", "text": "<new plain-text content, within ±5 chars of original_length>" }, ...]

Slots to retry:
${slotList}`;

  const userMessage = `## Job description — ${role} at ${company}

${jdText}

Retry the slot patch(es) now, respecting the character budget this time.`;

  return { systemPrompt, userMessage };
}
