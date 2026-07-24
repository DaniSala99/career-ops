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

Slots (id, kind, current length, current text):
${slotList}`;

  const userMessage = `## Job description — ${role} at ${company}

${jdText}

Propose the slot patches now.`;

  return { systemPrompt, userMessage };
}
