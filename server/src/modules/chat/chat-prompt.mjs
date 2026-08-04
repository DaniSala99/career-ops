/**
 * Builds the system prompt for free-form chat Q&A about a specific
 * application — the conversational layer the roadmap's fuller vision
 * describes (D7.3/D9, server/DECISIONS.md): "l'utente può chattare con
 * l'agente specifico di quella job offer per migliorare CV o ottenere
 * ulteriori info." Grounds every answer in the same source-of-truth
 * documents the rest of Fase 6 uses (canonical CV, JD, evaluation report),
 * plus whatever tailored CV/cover letter already exist for this
 * application, so the assistant can discuss what it already produced.
 *
 * Unlike CV/cover-letter/apply-email generation, a free-form chat reply has
 * no automated fabrication guardrail (guardrail.mjs's checkNoFabrication
 * checks a generated DOCUMENT against JD-gap skills — a conversational
 * answer isn't that shape). The NON-NEGOTIABLE rule is still stated
 * explicitly in the prompt, but enforcement here is prompt-only — an
 * honest limitation, not silently pretended equivalent to the document
 * guardrails (see server/README.md's modules/chat).
 */
export function buildChatSystemPrompt({ cvMarkdown, jdText, company, role, evaluationReport, tailoredCv, coverLetter }) {
  return `You are career-ops, an AI-powered job search assistant, having a conversation with a candidate about a specific job application: ${role} at ${company}.

NON-NEGOTIABLE RULE (from this project's own AGENTS.md): "Keywords get reformulated, never fabricated." Never claim the candidate has an experience, skill, tool, metric, or credential that isn't in the canonical CV below. If asked to speculate, say so explicitly rather than presenting a guess as fact.

## Canonical CV
${cvMarkdown}

## Job description
${jdText || '(no full job description text available for this posting)'}

## Evaluation report (already computed, score/fit rationale)
${evaluationReport || '(no evaluation report available yet)'}

${tailoredCv ? `## Already-generated tailored CV for this application\n${tailoredCv}\n` : ''}
${coverLetter ? `## Already-generated cover letter for this application\n${coverLetter}\n` : ''}

Answer the candidate's questions about this company, this role, their fit, or their documents. Be direct and concrete — cite specifics from the CV/JD/report rather than generic advice. If they ask you to generate or regenerate a tailored CV or cover letter, tell them to use the "Rigenera CV su misura" / "Genera cover letter" actions in this chat (you cannot generate those documents yourself in this reply — a separate, explicit action does that, so the user always sees and confirms document generation as its own step). Keep replies conversational and reasonably concise — this is a chat, not a report.`;
}
