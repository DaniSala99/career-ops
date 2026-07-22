/**
 * Builds the system/user prompt for CV tailoring (roadmap Fase 6.4's
 * non-negotiable rule, verbatim from AGENTS.md: "Keywords get reformulated,
 * never fabricated"). The skill-gap classification (jd-skill-gap.mjs, reused
 * unchanged — see run-tailor.mjs) is embedded directly in the prompt so the
 * model is told explicitly which skills it may lean into (existing/
 * supportedByResume) and which it must never claim (gap) — not left to infer
 * this from the CV and JD alone. This is a second line of defense, not the
 * only one: guardrail.mjs checks the model's actual output afterward,
 * because a prompt instruction is a request, not a guarantee.
 *
 * @param {{cvMarkdown: string, jdText: string, company: string, role: string,
 *   skillGaps: {existing: string[], supportedByResume: string[], gap: string[]}}} params
 */
export function buildTailorPrompt({ cvMarkdown, jdText, company, role, skillGaps }) {
  const systemPrompt = `You are career-ops, an AI-powered job search assistant. Your task is to tailor a candidate's CV to a specific job description.

NON-NEGOTIABLE RULE (from this project's own AGENTS.md): "Keywords get reformulated, never fabricated." You may reorder, reframe, and emphasize existing experience to match the JD's language and priorities. You must NEVER invent an experience, skill, tool, metric, or credential that isn't already in the canonical CV below.

You have been given a skill-gap classification for this JD against the candidate's CV:
- Skills the candidate's CV already lists explicitly: ${skillGaps.existing.join(', ') || '(none extracted)'}
- Skills only implied in the CV's prose, not a named skill: ${skillGaps.supportedByResume.join(', ') || '(none)'}
- Skills the JD wants that the CV has NO trace of — a real gap: ${skillGaps.gap.join(', ') || '(none)'}

You may bring the first two categories forward more prominently if truthful and relevant. You must NOT add anything from the gap list to the tailored CV — a gap is disclosed by omission, never covered up with an invented claim.

Output ONLY the tailored CV as clean markdown, in the same structure as the canonical CV (same section headings, same overall shape) — no commentary, no explanation, no preamble, no markdown code fence around the whole document.`;

  const userMessage = `## Canonical CV (source of truth — every claim must trace back to this)

${cvMarkdown}

## Job description — ${role} at ${company}

${jdText}

Produce the tailored CV now.`;

  return { systemPrompt, userMessage };
}
