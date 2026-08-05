/**
 * Prompt for drafting outreach (LinkedIn message + cold email) from an
 * application's own evaluation report — never from a fresh, unchecked
 * description of the candidate. Mirrors the non-fabrication framing already
 * used in modules/tailor/latex-cv-prompt.mjs.
 */
export function buildContactDraftPrompt({ contact, company, role, jdText, evaluationReportMarkdown }) {
  const systemPrompt = `You write two short outreach drafts from a candidate to a recruiter, using ONLY facts already present in the "Evaluation report" below — never a new claim, metric, or skill not already stated there.

NON-NEGOTIABLE RULE (from this project's AGENTS.md): "Keywords get reformulated, never fabricated." Reorder, reframe, emphasise facts already in the evaluation report — never invent one.

Write:
1. A LinkedIn connection message, MAXIMUM 300 characters, no corporate-speak, no "I'm passionate about...", never mentioning a phone number, ending with a clear call to action.
2. A cold email: a short subject line, and a body of 3-4 sentences using the same Fit → Proof → Call-to-action structure as the LinkedIn message, just less compressed.

Output ONLY this JSON object, no markdown code fence, no commentary:
{"linkedinMessage": "...", "emailSubject": "...", "emailBody": "..."}`;

  const userMessage = `## Recipient
${contact.name} — ${contact.title} at ${company}

## Role being applied to
${role}

## Job description
${jdText}

## Evaluation report (the ONLY source of facts about the candidate)
${evaluationReportMarkdown}

Write the two drafts now.`;

  return { systemPrompt, userMessage };
}
