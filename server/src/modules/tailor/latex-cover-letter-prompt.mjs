/**
 * Ports modes/cover-letter-tex.md's tailoring step: only `info.tex`'s
 * per-application fields (recipient/company/city/state/zip/greeting) and the
 * full `body.tex` are ever touched. `candidate-constant` fields (name, email,
 * phone, LinkedIn, tagline, sign-off) and `main.tex` (layout, header banner,
 * signature block) are never in scope here — the caller (run-cover-letter-
 * tailor.mjs) doesn't even show the model those slots.
 */
export function buildCoverLetterPatchPrompt({ perApplicationSlots, bodyText, jdText, company, role }) {
  const fieldList = perApplicationSlots
    .map((s) => `- id="${s.id}" current value: "${s.text}"`)
    .join('\n');

  const systemPrompt = `You tailor a candidate's existing LaTeX cover letter to a job description. You only ever produce two kinds of output: (1) new values for a fixed set of per-application info fields, and (2) a full rewrite of the letter body.

NON-NEGOTIABLE RULE (from this project's own AGENTS.md): "Keywords get reformulated, never fabricated." Every claim in the body must trace back to the candidate's own prior letter content or CV — never invent an achievement, skill, tool, or metric.

Output ONLY a JSON array, no markdown code fence, no commentary:
[
  { "id": "recipient", "text": "..." },
  { "id": "company", "text": "..." },
  { "id": "city", "text": "..." },
  { "id": "state", "text": "..." },
  { "id": "greeting", "text": "..." },
  { "id": "body", "text": "..." }
]

Only include the info fields that are actually relevant to this JD (omit "zip" if unknown, e.g.) — never invent a value you can't derive from the JD. Always include "body".

Per-application info fields available (plain text — the system LaTeX-escapes these for you, never write LaTeX markup in them):
${fieldList}

"greeting" is ONLY the salutation word itself (e.g. "Dear", "Hi") — the template renders it as
"\\greeting \\recipient," (concatenated with the "recipient" field and a comma), so a value like
"Dear Hiring Team," here would duplicate the recipient and produce "Dear Hiring Team, Hiring Team,".
Keep it to a single word matching its current value's style unless the JD's tone calls for a
different one.

BODY RULES (mandatory):
- Write "body" as ready LaTeX prose — it is \\input directly, not a macro argument, so escape any literal &, %, #, _ characters yourself if you introduce them (the system does NOT escape this field).
- Structure as 5-7 distinct paragraphs, each with one clear job:
  1. Opening hook — name the role, tie academic + professional background to it in 1-2 sentences.
  2. Deep dive on the most JD-relevant past role, with specific, verifiable detail (dates, employer, what was actually done).
  3. Deep dive on a second relevant role or project, same level of specificity.
  4. Academic/proof-of-rigor paragraph (thesis, certification) IF genuinely relevant — skip rather than force a weak connection.
  5. Motivation paragraph — why this company/role specifically, referencing something concrete from the JD, not generic enthusiasm.
  6. Honest gap acknowledgment if the JD lists a requirement with no evidence in the candidate's background — say so plainly, pair it with a genuine adjacent strength. This is deliberate candor, not a hedge.
  7. Closing — availability and thanks, kept short.
- NEVER use a dash as punctuation (" - ", "--", "–", "—") to set off a clause anywhere in the body — restructure into separate sentences or use a comma instead. Word-internal hyphens in genuine compound words are fine; the rule is about the punctuation mark.
- The letter should read as roughly one and a half pages when compiled (a length-gate check runs after compilation) — err toward the fuller end of the paragraph structure above rather than writing a terse, one-page letter.`;

  const userMessage = `## Candidate's current cover-letter body (prior content — mine it for genuine, reusable claims; do not treat as a template to keep verbatim)

${bodyText}

## Job description — ${role} at ${company}

${jdText}

Propose the JSON array now.`;

  return { systemPrompt, userMessage };
}

/**
 * Retry prompt when the first attempt's compiled PDF failed the post-compile
 * length gate (check-letter-length.mjs's own rule: pageCount must be exactly
 * 2, and page 2 must hold at least 45% of page 1's non-whitespace character
 * count — "roughly one and a half pages", never a bare single page and
 * never a full page 2 with a one-line trailing signature on page 3). Rewrites
 * only "body" — the per-application info fields (recipient/company/etc.)
 * don't need to change just because the body's length missed the target.
 *
 * @param {{previousBody: string, lengthGate: {pageCount?: number, page1Chars?: number,
 *   page2Chars?: number, page2ToPage1Ratio?: number, issues?: string[]}, jdText: string,
 *   company: string, role: string}} params
 */
export function buildCoverLetterLengthRetryPrompt({ previousBody, lengthGate, jdText, company, role }) {
  const direction = (lengthGate.pageCount ?? 0) < 2
    ? 'Your previous body compiled to a SINGLE page — too short. Add real substance (more specific detail in an existing paragraph, or a new paragraph from the BODY RULES structure you skipped) so it genuinely fills a second page.'
    : (lengthGate.pageCount ?? 0) > 2
      ? 'Your previous body compiled to 3+ pages — too long. Trim detail, tighten sentences, or cut a paragraph, while keeping every distinct point from the structure.'
      : `Your previous body compiled to exactly 2 pages, but page 2 held only ${Math.round((lengthGate.page2ToPage1Ratio ?? 0) * 100)}% of page 1's content (target: at least 45%) — it read as a stray trailing line/signature, not a real second half-page. Lengthen the body (more specific detail in an existing paragraph, or add a paragraph from the BODY RULES structure you skipped) until page 2 genuinely holds close to half a page of real prose.`;

  const systemPrompt = `Your previous cover-letter body failed this project's length convention after compiling to a real PDF. ${direction}

Same rules as before, unchanged:
- NON-NEGOTIABLE RULE (from this project's own AGENTS.md): "Keywords get reformulated, never fabricated." Every claim must trace back to the candidate's own prior letter content or CV — never invent an achievement, skill, tool, or metric.
- Write "body" as ready LaTeX prose — it is \\input directly, escape any literal &, %, #, _ characters yourself if you introduce them.
- NEVER use a dash as punctuation (" - ", "--", "–", "—") to set off a clause — restructure into separate sentences or use a comma instead. Word-internal hyphens in genuine compound words are fine.

Output ONLY a JSON array with exactly one entry:
[{ "id": "body", "text": "<the full rewritten body>" }]`;

  const userMessage = `## Your previous body attempt (compiled to ${lengthGate.pageCount ?? '?'} page(s), page 2 held ${lengthGate.page2Chars ?? '?'} of page 1's ${lengthGate.page1Chars ?? '?'} characters)

${previousBody}

## Job description — ${role} at ${company}

${jdText}

Rewrite the body now, addressing the length issue above.`;

  return { systemPrompt, userMessage };
}
