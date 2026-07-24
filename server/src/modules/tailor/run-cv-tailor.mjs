import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { config } from '../../config.mjs';
import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { callModel } from '../evaluate/anthropic-client.mjs';
import { estimateCostUsd } from '../evaluate/pricing.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { detectFamily, extractSlots, applyPatches, UNSUPPORTED_HINT } from '../../../../lib/latex-content.mjs';
import { compileLatexFile } from '../../../../generate-latex.mjs';
import { checkNoFabrication } from './guardrail.mjs';
import { buildCvPatchPrompt } from './latex-cv-prompt.mjs';
import { createDocument, getCanonicalDocument, getLatestTailoredDocument } from './documents-repo.mjs';
import { saveFile } from '../../lib/file-storage.mjs';
import { ApplicationNotFoundError, InsufficientJdError } from './errors.mjs';

const MIN_JD_LENGTH = 200;
const LENGTH_TOLERANCE_CHARS = 5; // same graphics-safety budget as patch-latex-content.mjs

export class UnsupportedLatexLayoutError extends Error {
  constructor() {
    super(UNSUPPORTED_HINT);
    this.name = 'UnsupportedLatexLayoutError';
  }
}

export class StructuringError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StructuringError';
  }
}

export class FabricationGuardrailError extends Error {
  constructor(violations) {
    super(`tailored CV introduced skill(s) not present in the canonical CV or JD-gap-classified as missing: ${violations.join(', ')} — rejected, not saved`);
    this.name = 'FabricationGuardrailError';
    this.violations = violations;
  }
}

export class LengthBudgetError extends Error {
  constructor(overBudget) {
    const lines = overBudget.map((r) => `${r.id}: ${r.originalLength} -> ${r.newLength} chars (${r.delta > 0 ? '+' : ''}${r.delta}, tolerance ±${LENGTH_TOLERANCE_CHARS})`);
    super(`patches exceed the ±${LENGTH_TOLERANCE_CHARS}-character graphics-safety budget:\n${lines.join('\n')}`);
    this.name = 'LengthBudgetError';
    this.overBudget = overBudget;
  }
}

export class RenderEngineError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RenderEngineError';
  }
}

/**
 * Validates and stores the user's own .tex CV as their canonical document
 * (applicationId=null) — the source every application's tailoring starts
 * from. Uses lib/latex-content.mjs's detectFamily unchanged: only the same
 * three layouts modes/latex-tex.md already supports (resumeSubheading,
 * tabularx-itemize, luxsleekCV) are accepted; anything else is rejected with
 * the same UNSUPPORTED_HINT the CLI mode shows, not silently accepted and
 * mishandled later.
 */
export async function uploadCanonicalCv(userId, texContent) {
  const family = detectFamily(texContent);
  if (!family) throw new UnsupportedLatexLayoutError();

  const slots = extractSlots(texContent, family);
  const document = await createDocument(userId, { kind: 'cv', format: 'latex', content: texContent });
  return { ...document, family, slotCount: slots.length };
}

/**
 * Tailors the user's canonical .tex CV in place for one application: only
 * the extracted prose slots are patched (never preamble/macros/structure),
 * within the same ±5-character graphics-safety budget
 * patch-latex-content.mjs enforces, guardrail-checked against the JD's
 * skill gaps, then compiled (compileOnly=true — this is the user's own
 * arbitrary template, not the built-in career-ops one, so the built-in
 * template's structural validation doesn't apply here — same distinction
 * generate-latex.mjs's own --compile-only flag makes for latex-tex mode).
 */
export async function tailorCvForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const canonical = await getCanonicalDocument(userId, 'cv');
  const family = detectFamily(canonical.content);
  if (!family) throw new UnsupportedLatexLayoutError(); // defensive — upload already validated this

  const slots = extractSlots(canonical.content, family);
  const jdSkills = extractJdSkills(jdText);
  const skillGaps = classifySkillGaps(jdSkills, canonical.content);

  const { systemPrompt, userMessage } = buildCvPatchPrompt({ slots, jdText, company: job.company, role: job.title });
  const model = config.llm.premiumModel;
  const result = await callModel({ model, systemPrompt, userMessage, tier: 'premium' });

  const patches = parsePatches(result.text);
  const slotIds = new Set(slots.map((s) => s.id));
  const unknown = patches.filter((p) => !slotIds.has(p.id));
  if (unknown.length > 0) {
    throw new StructuringError(`model proposed patches for unknown slot ids: ${unknown.map((p) => p.id).join(', ')}`);
  }

  const slotById = new Map(slots.map((s) => [s.id, s]));
  const overBudget = patches
    .map((p) => {
      const slot = slotById.get(p.id);
      const delta = p.text.length - slot.text.length;
      return { id: p.id, originalLength: slot.text.length, newLength: p.text.length, delta };
    })
    .filter((r) => Math.abs(r.delta) > LENGTH_TOLERANCE_CHARS);
  if (overBudget.length > 0) {
    throw new LengthBudgetError(overBudget);
  }

  const guardrail = checkNoFabrication(patches.map((p) => p.text).join('\n'), skillGaps.gap);
  if (!guardrail.ok) {
    throw new FabricationGuardrailError(guardrail.violations);
  }

  const patchedTex = applyPatches(canonical.content, patches, slots);

  const document = await createDocument(userId, {
    applicationId,
    kind: 'cv',
    format: 'latex',
    content: patchedTex,
  });

  const compile = await compileTexAndStore(userId, applicationId, patchedTex);

  return {
    document,
    patchedSlotCount: patches.length,
    model,
    costUsd: estimateCostUsd(model, result.usage),
    compile,
  };
}

function parsePatches(text) {
  const cleaned = text.trim().replace(/^```(?:json)?\n?/i, '').replace(/```\s*$/, '').trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch (err) {
    throw new StructuringError(`model did not return valid JSON: ${err.message}`);
  }
  if (!Array.isArray(parsed) || !parsed.every((p) => p && typeof p.id === 'string' && typeof p.text === 'string')) {
    throw new StructuringError('model output must be a JSON array of {id, text} objects');
  }
  return parsed;
}

/**
 * Compiles a .tex string via generate-latex.mjs's compileLatexFile (needs a
 * real file on disk — see its own stat()/log-path logic) and, on success,
 * stores the resulting PDF. A missing LaTeX engine (no tectonic/pdflatex) is
 * a real, expected condition in some environments — reported honestly, not
 * papered over, same as every other render step in this project.
 */
async function compileTexAndStore(userId, applicationId, texContent) {
  const workDir = await mkdtemp(join(tmpdir(), 'career-ops-cv-tex-'));
  try {
    const texPath = join(workDir, 'cv.tex');
    await writeFile(texPath, texContent, 'utf-8');
    const pdfPath = join(workDir, 'cv.pdf');
    const report = await compileLatexFile(texPath, texContent, pdfPath, true);
    if (!report.compiled) {
      return { compiled: false, error: report.compileError || (report.issues || []).join('; ') || 'unknown error' };
    }

    const pdfBuffer = await readFile(pdfPath);
    const pdfDocId = randomUUID();
    const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
    await saveFile(storageRelPath, pdfBuffer);
    const pdfDocument = await createDocument(userId, {
      id: pdfDocId,
      applicationId,
      kind: 'cv',
      format: 'pdf',
      fileUrl: storageRelPath,
    });
    return { compiled: true, pdfDocument, pageCount: report.pdf?.pageCount };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
