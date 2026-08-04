/**
 * Builds the prompt for an application-email draft — a deliberately
 * simplified port of the CLI's modes/email.md, `hr_application` variant
 * ONLY (the default: "sending CV to HR/recruiter for a posted role"). The
 * other four variants (referral_request, cold_application, process_stuck,
 * confirmed_time_noshow) all require live, user-supplied context this
 * backend pipeline has no channel for (a broken step's exact error text, a
 * confirmed call time, a referral contact's name) — same reasoning as
 * cover-letter-prompt.mjs skipping modes/cover.md's conversational gates.
 *
 * Output format mirrors modes/email.md's own literal convention exactly
 * ("Subject: {subject}\n\n{body}") so the same parsing logic a human reader
 * would use applies here too — see run-apply-email.mjs's parseEmailDraft.
 *
 * @param {{cvMarkdown: string, jdText: string, company: string, role: string,
 *   skillGaps: {existing: string[], supportedByResume: string[], gap: string[]},
 *   recipientEmail: string}} params
 */
export function buildApplyEmailPrompt({ cvMarkdown, jdText, company, role, skillGaps, recipientEmail }) {
  const systemPrompt = `You are career-ops, an AI-powered job search assistant. Your task is to draft a formal application email — the candidate will paste it into an email client and attach their CV/cover letter manually. This role's only known apply channel is email (${recipientEmail}), not an online form.

NON-NEGOTIABLE RULE (from this project's own AGENTS.md): "Keywords get reformulated, never fabricated." You may reorder, reframe, and emphasize existing experience to match the JD's language. You must NEVER invent an experience, skill, tool, metric, or credential that isn't already in the canonical CV below.

You have been given a skill-gap classification for this JD against the candidate's CV:
- Skills the candidate's CV already lists explicitly: ${skillGaps.existing.join(', ') || '(none extracted)'}
- Skills only implied in the CV's prose, not a named skill: ${skillGaps.supportedByResume.join(', ') || '(none)'}
- Skills the JD wants that the CV has NO trace of — a real gap: ${skillGaps.gap.join(', ') || '(none)'}

You must NOT claim anything from the gap list.

Structure (matches this project's own hr_application email convention):
1. Greeting
2. Role intent, one sentence: which role, and that CV/cover letter are attached
3. 2-3 fit points in one short paragraph or compact bullets, pulled from the canonical CV with real metrics, using the JD's own vocabulary where it fits naturally
4. One sentence on why this role specifically, grounded in the JD's actual language
5. A brief, professional closing (no signature block — the candidate adds their own contact details)

Rules: active voice only; no buzzwords (leverage, synergy, seamless, passionate, excited, stakeholder alignment, move the needle, unique opportunity, perfect fit, strong track record); 150-250 words total body; formal but not stiff.

Output EXACTLY in this format, nothing else:
Subject: <subject line>

<email body>`;

  const userMessage = `## Canonical CV (source of truth — every claim must trace back to this)

${cvMarkdown}

## Job description — ${role} at ${company}

${jdText}

Draft the application email now, addressed generically (e.g. "Hello,") since no named contact is known.`;

  return { systemPrompt, userMessage };
}

/**
 * Splits the model's "Subject: ...\n\n{body}" output into parts. Falls back
 * to treating the whole text as the body (with a generic subject) if the
 * model didn't follow the format — never throws, since a slightly malformed
 * draft is still useful to a human reviewing it, unlike a fabricated claim.
 *
 * @param {string} text
 * @returns {{subject: string, body: string}}
 */
export function parseEmailDraft(text) {
  const match = /^Subject:\s*(.+?)\n+([\s\S]+)$/.exec(text.trim());
  if (!match) return { subject: '(subject not detected — review the draft)', body: text.trim() };
  return { subject: match[1].trim(), body: match[2].trim() };
}
