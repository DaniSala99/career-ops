import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..', '..', '..'); // server/src/modules/evaluate -> repo root

const PATHS = {
  shared: join(ROOT, 'modes', '_shared.md'),
  oferta: join(ROOT, 'modes', 'oferta.md'),
};

function readModeFile(path, label) {
  if (!existsSync(path)) {
    throw new Error(`evaluate: required mode file missing at ${path} (${label}) — cannot build a scoring prompt without it`);
  }
  return readFileSync(path, 'utf-8').trim();
}

/**
 * Builds the system prompt for a job evaluation call, mirroring the proven
 * pattern in ../../../../openai-eval.mjs (shared context + evaluation mode +
 * candidate resume + operating rules + machine-readable SCORE_SUMMARY
 * trailer). Unlike the CLI script, missing mode files throw instead of
 * degrading to a placeholder — a server call should never silently score
 * against blank instructions.
 *
 * @param {string} cvMarkdown - the user's canonical CV (documents table)
 * @returns {string}
 */
export function buildSystemPrompt(cvMarkdown) {
  const sharedContext = readModeFile(PATHS.shared, 'modes/_shared.md');
  const ofertaLogic = readModeFile(PATHS.oferta, 'modes/oferta.md');

  return `You are career-ops, an AI-powered job search assistant.
You evaluate job offers against the user's CV using a structured A-G scoring system.

Your evaluation methodology is defined below. Follow it exactly.

═══════════════════════════════════════════════════════
SYSTEM CONTEXT (_shared.md)
═══════════════════════════════════════════════════════
${sharedContext}

═══════════════════════════════════════════════════════
EVALUATION MODE (oferta.md)
═══════════════════════════════════════════════════════
${ofertaLogic}

═══════════════════════════════════════════════════════
CANDIDATE RESUME (cv.md)
═══════════════════════════════════════════════════════
${cvMarkdown}

═══════════════════════════════════════════════════════
IMPORTANT OPERATING RULES FOR THIS SESSION
═══════════════════════════════════════════════════════
1. You do NOT have access to WebSearch, Playwright, or file writing tools.
   - Block D (Comp research): use training-data salary estimates; note them as estimates.
   - Block G (Legitimacy): analyze JD text only; skip URL/page freshness checks.
   - Report saving is handled by the caller, not by you.
2. Generate Blocks A through G in full.
3. At the very end, output this exact machine-readable block:

---SCORE_SUMMARY---
COMPANY: <company name or "Unknown">
ROLE: <role title>
SCORE: <global score as decimal, e.g. 3.8>
ARCHETYPE: <detected archetype>
LEGITIMACY: <High Confidence | Proceed with Caution | Suspicious>
---END_SUMMARY---
`;
}
