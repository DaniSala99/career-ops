import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, writeFile, rm } from 'fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { estimateCostUsd } from '../evaluate/pricing.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { detectFamily, extractSlots, applyPatches, UNSUPPORTED_HINT } from '../../../../lib/latex-content.mjs';
import { compileLatexFile } from '../../../../generate-latex.mjs';
import { stripTrailingBlankPages } from '../../../../lib/pdf-blank-page.mjs';
import { checkNoFabrication } from './guardrail.mjs';
import { buildCvPatchPrompt, buildCvPatchRetryPrompt } from './latex-cv-prompt.mjs';
import { createDocument, getCanonicalDocument, getLatestTailoredDocument } from './documents-repo.mjs';
import { saveFile, readStoredFile, saveDirectoryFiles, copyDirectoryFiles, resolveStoragePath } from '../../lib/file-storage.mjs';
import { extractZipEntries } from '../../lib/zip-extract.mjs';
import { ApplicationNotFoundError, InsufficientJdError, InvalidPdfError } from './errors.mjs';

const MIN_JD_LENGTH = 200;
const LENGTH_TOLERANCE_CHARS = 5; // same graphics-safety budget as patch-latex-content.mjs
const MAX_BUDGET_RETRIES = 2; // per-application, not per-slot — see tailorCvForApplication's retry loop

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

export class RenderEngineError extends Error {
  constructor(message) {
    super(message);
    this.name = 'RenderEngineError';
  }
}

export class ZipTexCountError extends Error {
  constructor(count, names) {
    const detail = count === 0
      ? 'no .tex file found in the zip'
      : `zip must contain exactly one .tex file, found ${count}: ${names.join(', ')}`;
    super(`CV zip upload: ${detail}`);
    this.name = 'ZipTexCountError';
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
 * Roadmap Fase 6.3's path (a): "use my PDF as-is" — for a user whose CV is
 * already a finished PDF with nothing to extract/patch (no .tex source).
 * Stored as its own canonical shape (format='pdf_uploaded', content=null,
 * see the cvFormatEnum comment in schema.mjs) rather than parsed into a
 * tailorable document — path (b) ("import my PDF" -> canonical markdown ->
 * re-render) is a different, riskier feature this does not attempt (parsing
 * accuracy, mandatory review of extracted content — see ROADMAP-APP.md's
 * Fase 6.3). Only a cheap magic-byte sanity check, same "never fake success"
 * spirit as every other upload path here — not a full PDF structure
 * validation.
 */
export async function uploadCanonicalCvPdf(userId, buffer) {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new InvalidPdfError();
  }
  const docId = randomUUID();
  const storageRelPath = `${userId}/canonical/cv-pdf/${docId}.pdf`;
  await saveFile(storageRelPath, buffer);
  return createDocument(userId, { id: docId, kind: 'cv', format: 'pdf_uploaded', fileUrl: storageRelPath });
}

/**
 * Same canonical-CV upload as uploadCanonicalCv, but from a zip of the
 * user's whole LaTeX project instead of a bare .tex file — so
 * \includegraphics/custom .cls/font files work. Requires exactly one .tex
 * entry (that becomes the tailorable source, same validation as the plain
 * upload); everything else is stored as a sibling asset in the same
 * directory, so tectonic/pdflatex's cwd-relative asset resolution
 * (generate-latex.mjs runs the compiler with cwd = the .tex file's own
 * directory) picks them up automatically at compile time — no path
 * rewriting needed.
 */
export async function uploadCanonicalCvZip(userId, zipBuffer) {
  const entries = extractZipEntries(zipBuffer);
  const texEntries = entries.filter((e) => e.name.toLowerCase().endsWith('.tex'));
  if (texEntries.length !== 1) {
    throw new ZipTexCountError(texEntries.length, texEntries.map((e) => e.name));
  }
  const texContent = texEntries[0].buffer.toString('utf-8');

  const family = detectFamily(texContent);
  if (!family) throw new UnsupportedLatexLayoutError();
  const slots = extractSlots(texContent, family);

  const assets = entries.filter((e) => e !== texEntries[0]);
  const docId = randomUUID();
  const relDir = `${userId}/canonical/cv/${docId}`;
  await saveDirectoryFiles(relDir, [{ name: 'cv.tex', buffer: texEntries[0].buffer }, ...assets]);

  const document = await createDocument(userId, {
    id: docId, kind: 'cv', format: 'latex', content: texContent, fileUrl: relDir,
  });
  return { ...document, family, slotCount: slots.length, assetCount: assets.length };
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
 *
 * If the canonical CV is a ready-made PDF instead (uploadCanonicalCvPdf,
 * path (a) above), there is no prose to tailor at all — delegates to
 * attachUploadedCvPdf, which skips the JD/LLM/compile pipeline entirely.
 */
export async function tailorCvForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const canonical = await getCanonicalDocument(userId, 'cv');
  if (canonical.format === 'pdf_uploaded') {
    return attachUploadedCvPdf(userId, applicationId, canonical);
  }

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const family = detectFamily(canonical.content);
  if (!family) throw new UnsupportedLatexLayoutError(); // defensive — upload already validated this

  const slots = extractSlots(canonical.content, family);
  const slotById = new Map(slots.map((s) => [s.id, s]));
  const jdSkills = extractJdSkills(jdText);
  const skillGaps = classifySkillGaps(jdSkills, canonical.content);

  const { systemPrompt, userMessage } = buildCvPatchPrompt({ slots, jdText, company: job.company, role: job.title });
  const result = await callModel({ userId, systemPrompt, userMessage, tier: 'premium' });
  const model = result.model;
  let totalCostUsd = estimateCostUsd(model, result.usage) ?? 0;

  let patches = parsePatches(result.text);
  const slotIds = new Set(slots.map((s) => s.id));
  const unknown = patches.filter((p) => !slotIds.has(p.id));
  if (unknown.length > 0) {
    throw new StructuringError(`model proposed patches for unknown slot ids: ${unknown.map((p) => p.id).join(', ')}`);
  }

  // Budget-violation retry loop: instead of failing the whole tailoring on a
  // single over-length slot, ask the model to retry just the violating
  // slot(s) up to MAX_BUDGET_RETRIES times. Converges quickly in practice —
  // "return the original text unchanged" is always a valid, in-budget
  // response the retry prompt explicitly offers, so a slot that truly can't
  // be improved within budget resolves on the first retry.
  let overBudget = computeOverBudget(patches, slotById);
  let budgetRetries = 0;
  while (overBudget.length > 0 && budgetRetries < MAX_BUDGET_RETRIES) {
    budgetRetries += 1;
    const violatingIds = new Set(overBudget.map((r) => r.id));
    const retrySlots = overBudget.map((r) => slotById.get(r.id));
    const retryPrompt = buildCvPatchRetryPrompt({ slots: retrySlots, jdText, company: job.company, role: job.title, violations: overBudget });
    const retryResult = await callModel({ userId, systemPrompt: retryPrompt.systemPrompt, userMessage: retryPrompt.userMessage, tier: 'premium' });
    totalCostUsd += estimateCostUsd(retryResult.model, retryResult.usage) ?? 0;

    const retryPatches = parsePatches(retryResult.text);
    const unauthorized = retryPatches.filter((p) => !violatingIds.has(p.id));
    if (unauthorized.length > 0) {
      throw new StructuringError(`retry proposed patches for slot ids outside the requested retry set: ${unauthorized.map((p) => p.id).join(', ')}`);
    }
    const retryById = new Map(retryPatches.map((p) => [p.id, p]));

    // A violating slot the retry didn't mention at all falls back to its
    // original text too — same as an explicit "unchanged" response.
    patches = patches.map((p) => (violatingIds.has(p.id) ? (retryById.get(p.id) ?? { id: p.id, text: slotById.get(p.id).text }) : p));

    overBudget = computeOverBudget(patches, slotById);
  }

  // Retries exhausted and the model still can't fit these — drop just those
  // patches (leave the original wording) rather than failing the whole
  // tailoring. Reported honestly via droppedSlots, not silently swallowed.
  const droppedSlots = overBudget.map((r) => ({
    id: r.id,
    reason: `model could not fit a patch within the ±${LENGTH_TOLERANCE_CHARS}-character budget after ${budgetRetries} retr${budgetRetries === 1 ? 'y' : 'ies'} — left unpatched`,
  }));
  if (overBudget.length > 0) {
    const stillViolatingIds = new Set(overBudget.map((r) => r.id));
    patches = patches.filter((p) => !stillViolatingIds.has(p.id));
  }

  // Slots patched back to their exact original text (an explicit "unchanged"
  // retry response, or the drop-fallback above) carry no real change — drop
  // them so the guardrail and diff view reflect only actual edits.
  patches = patches.filter((p) => p.text !== slotById.get(p.id).text);

  const guardrail = checkNoFabrication(patches.map((p) => p.text).join('\n'), skillGaps.gap);
  if (!guardrail.ok) {
    throw new FabricationGuardrailError(guardrail.violations);
  }

  const patchedTex = applyPatches(canonical.content, patches, slots);

  let document;
  let compile;
  if (canonical.fileUrl) {
    // Canonical CV came from a zip (Task 2) — its assets live in
    // canonical.fileUrl; copy them into a fresh per-application directory
    // alongside the patched cv.tex and compile there (compileCvBundleAndStore),
    // same "every application keeps exactly what was used, forever"
    // principle as attachUploadedCvPdf and the cover-letter bundle path.
    const outDocId = randomUUID();
    const outRelDir = `${userId}/${applicationId}/cv/${outDocId}`;
    await copyDirectoryFiles(canonical.fileUrl, outRelDir, ['cv.tex']);
    await saveDirectoryFiles(outRelDir, [{ name: 'cv.tex', buffer: Buffer.from(patchedTex, 'utf-8') }]);
    document = await createDocument(userId, {
      id: outDocId, applicationId, kind: 'cv', format: 'latex', content: patchedTex, fileUrl: outRelDir,
    });
    compile = await compileCvBundleAndStore(userId, applicationId, outRelDir, patchedTex);
  } else {
    document = await createDocument(userId, {
      applicationId, kind: 'cv', format: 'latex', content: patchedTex,
    });
    compile = await compileTexAndStore(userId, applicationId, patchedTex);
  }

  // Page-count gate (found live, 2026-08-07): the per-slot ±5-character
  // budget doesn't bound the document's total length, so a tailored CV can
  // still grow onto an unwanted extra page even with every individual patch
  // in budget. The cover letter already has an equivalent check
  // (run-cover-letter-tailor.mjs's runLengthGate); the CV didn't.
  if (compile.compiled && compile.pageCount) {
    const canonicalPageCount = await getCanonicalPageCount(canonical);
    if (canonicalPageCount && compile.pageCount > canonicalPageCount) {
      compile.pageCountWarning =
        `Il CV tailorizzato occupa ${compile.pageCount} pagine, contro ${canonicalPageCount} del CV originale — ` +
        'probabile pagina in eccesso, quasi vuota, per testo troppo lungo. Controlla il PDF prima di inviarlo.';
    }
  }

  return {
    document,
    tailored: true,
    patchedSlotCount: patches.length,
    model,
    costUsd: totalCostUsd,
    budgetRetries,
    droppedSlots,
    compile,
  };
}

/**
 * The PDF-as-is path (a): copies the canonical PDF's bytes into a new
 * per-application document rather than pointing at the canonical file
 * directly — same "every application keeps exactly what was used, forever"
 * principle compileTexAndStore follows for the tailored-LaTeX path (see
 * ROADMAP-APP.md's Fase 6.6 on document versioning), so a later edit/re-
 * upload of the canonical CV never silently changes what an already-
 * "tailored" application shows.
 */
async function attachUploadedCvPdf(userId, applicationId, canonical) {
  const buffer = await readStoredFile(canonical.fileUrl);
  const pdfDocId = randomUUID();
  const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
  await saveFile(storageRelPath, buffer);
  const pdfDocument = await createDocument(userId, {
    id: pdfDocId,
    applicationId,
    kind: 'cv',
    format: 'pdf_uploaded',
    fileUrl: storageRelPath,
  });

  return {
    document: pdfDocument,
    tailored: false,
    reason: 'canonical CV is a ready-made PDF you uploaded as-is — nothing to tailor, attached unchanged',
    patchedSlotCount: 0,
    model: null,
    costUsd: 0,
    budgetRetries: 0,
    droppedSlots: [],
    compile: { compiled: true, pdfDocument },
  };
}

/**
 * Compiles the CANONICAL (untailored) CV to find its own page count, purely
 * as a comparison baseline — no document row created, no per-application
 * artifact, just a throwaway probe compile in a temp dir. Used to catch a
 * real gap found live: the ±5-character-per-slot budget bounds each patch
 * individually but not the document's total length, so a few slots each a
 * little longer (still within budget) can still shift word-wrapping enough
 * to overflow onto an unwanted, mostly-blank extra page — something no
 * per-slot check can catch, only a real post-compile page count can.
 * Never throws: a failure here (e.g. no LaTeX engine) just means the
 * comparison is skipped, not that tailoring itself fails.
 *
 * @param {{content: string, fileUrl?: string|null}} canonical
 * @returns {Promise<number|null>}
 */
async function getCanonicalPageCount(canonical) {
  try {
    if (canonical.fileUrl) {
      const absDir = resolveStoragePath(canonical.fileUrl);
      const texPath = join(absDir, 'cv.tex');
      const probePdfPath = join(absDir, `.page-count-probe-${randomUUID()}.pdf`);
      try {
        const report = await compileLatexFile(texPath, canonical.content, probePdfPath, true);
        return report.compiled ? report.pdf?.pageCount ?? null : null;
      } finally {
        await rm(probePdfPath, { force: true }).catch(() => {});
      }
    }
    const workDir = await mkdtemp(join(tmpdir(), 'career-ops-cv-canonical-probe-'));
    try {
      const texPath = join(workDir, 'cv.tex');
      await writeFile(texPath, canonical.content, 'utf-8');
      const pdfPath = join(workDir, 'cv.pdf');
      const report = await compileLatexFile(texPath, canonical.content, pdfPath, true);
      return report.compiled ? report.pdf?.pageCount ?? null : null;
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  } catch {
    return null;
  }
}

function computeOverBudget(patches, slotById) {
  return patches
    .map((p) => {
      const slot = slotById.get(p.id);
      const delta = p.text.length - slot.text.length;
      return { id: p.id, originalLength: slot.text.length, newLength: p.text.length, delta };
    })
    .filter((r) => Math.abs(r.delta) > LENGTH_TOLERANCE_CHARS);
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

    const blankPageResult = await stripTrailingBlankPages(pdfPath);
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
    return {
      compiled: true,
      pdfDocument,
      pageCount: blankPageResult.stripped ? blankPageResult.pageCount : report.pdf?.pageCount,
      blankPagesRemoved: blankPageResult.removedPages,
    };
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

/**
 * Compiles a CV bundle that already lives in real storage (a zip-uploaded
 * canonical CV's per-application copy, see tailorCvForApplication) — no
 * temp-dir round trip needed, unlike compileTexAndStore's single-file case,
 * because the sibling assets (images, .cls, etc.) already sit next to
 * cv.tex in outRelDir, and generate-latex.mjs's compileLatexFile runs the
 * LaTeX engine with cwd = the .tex file's own directory, so relative asset
 * references resolve correctly with no path rewriting.
 */
async function compileCvBundleAndStore(userId, applicationId, outRelDir, patchedTex) {
  const absDir = resolveStoragePath(outRelDir);
  const texPath = join(absDir, 'cv.tex');
  const pdfPath = join(absDir, 'cv.pdf');
  const report = await compileLatexFile(texPath, patchedTex, pdfPath, true);
  if (!report.compiled) {
    return { compiled: false, error: report.compileError || (report.issues || []).join('; ') || 'unknown error' };
  }

  const blankPageResult = await stripTrailingBlankPages(pdfPath);
  const pdfBuffer = await readFile(pdfPath);
  const pdfDocId = randomUUID();
  const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
  await saveFile(storageRelPath, pdfBuffer);
  const pdfDocument = await createDocument(userId, {
    id: pdfDocId, applicationId, kind: 'cv', format: 'pdf', fileUrl: storageRelPath,
  });
  return {
    compiled: true,
    pdfDocument,
    pageCount: blankPageResult.stripped ? blankPageResult.pageCount : report.pdf?.pageCount,
    blankPagesRemoved: blankPageResult.removedPages,
  };
}
