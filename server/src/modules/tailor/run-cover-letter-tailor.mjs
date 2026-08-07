import { randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile } from 'fs/promises';
import { resolve, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { extractZipEntries } from '../../lib/zip-extract.mjs';
import { getApplication } from '../applications/repo.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { estimateCostUsd } from '../evaluate/pricing.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { buildLetterManifest, applyLetterPatches } from '../../../../lib/letter-content.mjs';
import { compileLatexFile } from '../../../../generate-latex.mjs';
import { checkNoFabrication } from './guardrail.mjs';
import { buildCoverLetterPatchPrompt, buildCoverLetterLengthRetryPrompt } from './latex-cover-letter-prompt.mjs';
import {
  createDocument, getCanonicalDocument, CanonicalDocumentNotFoundError,
} from './documents-repo.mjs';
import {
  saveDirectoryFiles, readDirectoryFile, copyDirectoryFiles, resolveStoragePath, saveFile, readStoredFile,
} from '../../lib/file-storage.mjs';
import { ApplicationNotFoundError, InsufficientJdError, InvalidPdfError } from './errors.mjs';

const execFileAsync = promisify(execFile);
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const MIN_JD_LENGTH = 200;
const REQUIRED_FILES = ['main.tex', 'info.tex', 'body.tex'];
// D19 continuation (server/DECISIONS.md): the length gate (runLengthGate
// below) already detected "page 1 full, page 2 a stray trailing line" —
// found live — but nothing retried on that failure, so a real user saw the
// exact PDF the gate itself flagged as invalid. Same retry-on-violation
// pattern run-cv-tailor.mjs already uses for its character budget.
const MAX_LENGTH_RETRIES = 2;

export class MissingBundleFilesError extends Error {
  constructor(missing) {
    super(`cover-letter bundle must include ${REQUIRED_FILES.join(', ')} — missing: ${missing.join(', ')}`);
    this.name = 'MissingBundleFilesError';
  }
}

export class StructuringError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StructuringError';
  }
}

export class CandidateConstantPatchError extends Error {
  constructor(ids) {
    super(`model proposed patches to candidate-constant field(s) (${ids.join(', ')}) — those stay fixed across applications unless the user explicitly asks; rejected`);
    this.name = 'CandidateConstantPatchError';
  }
}

export class FabricationGuardrailError extends Error {
  constructor(violations) {
    super(`tailored cover letter introduced skill(s) not present in the canonical CV or JD-gap-classified as missing: ${violations.join(', ')} — rejected, not saved`);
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

/**
 * Stores the user's own main.tex + info.tex + body.tex (+ any sibling asset,
 * e.g. sig.png) as their canonical cover-letter bundle (applicationId=null).
 * Unlike the CV (a single .tex, stored directly in documents.content), this
 * is a multi-file bundle — stored as real files under
 * server/storage/<userId>/canonical/cover-letter/<docId>/ (file-storage.mjs),
 * with documents.fileUrl pointing at that directory (see server/DECISIONS.md).
 *
 * @param {Array<{name: string, buffer: Buffer}>} files
 */
export async function uploadCanonicalCoverLetter(userId, files) {
  const names = files.map((f) => f.name);
  const missing = REQUIRED_FILES.filter((n) => !names.includes(n));
  if (missing.length > 0) throw new MissingBundleFilesError(missing);

  const docId = randomUUID();
  const relDir = `${userId}/canonical/cover-letter/${docId}`;
  await saveDirectoryFiles(relDir, files);

  const document = await createDocument(userId, {
    id: docId,
    kind: 'cover_letter',
    format: 'latex',
    fileUrl: relDir,
  });
  return { ...document, files: names };
}

/**
 * Same canonical cover-letter upload as uploadCanonicalCoverLetter, but
 * from a zip of the bundle instead of 3+ separate multipart fields —
 * extractZipEntries already produces the same {name, buffer}[] shape, so
 * this is a thin wrapper; uploadCanonicalCoverLetter's own REQUIRED_FILES
 * check (main.tex/info.tex/body.tex must be present) still applies
 * unchanged.
 */
export async function uploadCanonicalCoverLetterZip(userId, zipBuffer) {
  const files = extractZipEntries(zipBuffer);
  return uploadCanonicalCoverLetter(userId, files);
}

/**
 * Mirrors run-cv-tailor.mjs's uploadCanonicalCvPdf exactly: a ready-made
 * cover-letter PDF with nothing to personalize, stored as its own canonical
 * shape (format='pdf_uploaded', fileUrl=the PDF, no directory bundle).
 * Attached unchanged to every application (see attachUploadedCoverLetterPdf)
 * — the tradeoff (no per-application info.tex/body.tex patching) is the
 * same one the CV path already makes and the user already understands from
 * that UI.
 */
export async function uploadCanonicalCoverLetterPdf(userId, buffer) {
  if (buffer.subarray(0, 5).toString('latin1') !== '%PDF-') {
    throw new InvalidPdfError();
  }
  const docId = randomUUID();
  const storageRelPath = `${userId}/canonical/cover-letter-pdf/${docId}.pdf`;
  await saveFile(storageRelPath, buffer);
  return createDocument(userId, { id: docId, kind: 'cover_letter', format: 'pdf_uploaded', fileUrl: storageRelPath });
}

/**
 * Tailors the user's canonical cover-letter bundle in place for one
 * application: info.tex's per-application fields get patched freely (no
 * character budget — a company name is a different length every time by
 * design), body.tex is fully rewritten, main.tex and any other sibling asset
 * are copied unchanged. Same D-series philosophy as the CV path: never
 * fabricate, guardrail-checked against the canonical CV's own content when
 * one exists.
 */
export async function tailorCoverLetterForApplication(userId, applicationId) {
  const application = await getApplication(userId, applicationId);
  if (!application) throw new ApplicationNotFoundError(applicationId);

  const job = await getJobById(application.jobId);
  if (!job) throw new ApplicationNotFoundError(applicationId);

  const canonical = await getCanonicalDocument(userId, 'cover_letter');
  if (canonical.format === 'pdf_uploaded') {
    return attachUploadedCoverLetterPdf(userId, applicationId, canonical);
  }

  const jdText = (job.descriptionRaw ?? '').trim();
  if (jdText.length < MIN_JD_LENGTH) {
    throw new InsufficientJdError(job.id, jdText.length);
  }

  const infoTex = await readDirectoryFile(canonical.fileUrl, 'info.tex');
  const bodyTex = await readDirectoryFile(canonical.fileUrl, 'body.tex');
  const manifest = buildLetterManifest('info.tex', 'body.tex', infoTex.toString('utf-8'), bodyTex.toString('utf-8'));

  const perApplicationSlots = manifest.slots.filter((s) => s.kind === 'per-application');
  const bodySlot = manifest.slots.find((s) => s.id === 'body');

  // Guardrail source: the canonical CV, when one has been uploaded AND has
  // text content to cross-check against — the same cross-check
  // modes/cover-letter-tex.md itself recommends ("if cv.md exists,
  // cross-check claims against it"). A user might have a cover letter
  // without a CV uploaded yet, or a PDF-as-is canonical CV with no
  // extractable text (run-cv-tailor.mjs's uploadCanonicalCvPdf,
  // content=null) — degrade gracefully rather than block in either case.
  let skillGaps = { gap: [] };
  try {
    const canonicalCv = await getCanonicalDocument(userId, 'cv');
    if (canonicalCv.content) {
      const jdSkills = extractJdSkills(jdText);
      skillGaps = classifySkillGaps(jdSkills, canonicalCv.content);
    }
  } catch (err) {
    if (!(err instanceof CanonicalDocumentNotFoundError)) throw err;
  }

  const { systemPrompt, userMessage } = buildCoverLetterPatchPrompt({
    perApplicationSlots,
    bodyText: bodySlot.text,
    jdText,
    company: job.company,
    role: job.title,
  });

  const result = await callModel({ userId, systemPrompt, userMessage, tier: 'premium' });
  const model = result.model;

  const patches = parsePatches(result.text);
  const slotIds = new Set(manifest.slots.map((s) => s.id));
  const unknown = patches.filter((p) => !slotIds.has(p.id));
  if (unknown.length > 0) {
    throw new StructuringError(`model proposed patches for unknown field ids: ${unknown.map((p) => p.id).join(', ')}`);
  }
  const constantIds = manifest.slots.filter((s) => s.kind === 'candidate-constant').map((s) => s.id);
  const touchedConstants = patches.filter((p) => constantIds.includes(p.id));
  if (touchedConstants.length > 0) {
    throw new CandidateConstantPatchError(touchedConstants.map((p) => p.id));
  }

  const bodyPatch = patches.find((p) => p.id === 'body');
  const guardrailText = [bodyPatch?.text, ...patches.filter((p) => p.id !== 'body').map((p) => p.text)].filter(Boolean).join('\n');
  const guardrail = checkNoFabrication(guardrailText, skillGaps.gap);
  if (!guardrail.ok) {
    throw new FabricationGuardrailError(guardrail.violations);
  }

  const { infoTex: newInfoTex, bodyTex: newBodyTex } = applyLetterPatches(
    infoTex.toString('utf-8'), bodyTex.toString('utf-8'), patches, manifest.slots,
  );

  const outDocId = randomUUID();
  const outRelDir = `${userId}/${applicationId}/cover-letter/${outDocId}`;
  await copyDirectoryFiles(canonical.fileUrl, outRelDir, ['info.tex', 'body.tex']);
  await saveDirectoryFiles(outRelDir, [
    { name: 'info.tex', buffer: Buffer.from(newInfoTex, 'utf-8') },
    { name: 'body.tex', buffer: Buffer.from(newBodyTex, 'utf-8') },
  ]);

  const document = await createDocument(userId, {
    id: outDocId,
    applicationId,
    kind: 'cover_letter',
    format: 'latex',
    fileUrl: outRelDir,
  });

  let totalCostUsd = estimateCostUsd(model, result.usage) ?? 0;
  let currentBodyText = newBodyTex;
  let compile = await compileBundleOnly(outRelDir);

  // Length-gate retry loop (D19 continuation): rewrite only "body" — the
  // per-application info fields don't need to change just because length
  // missed the target — and recompile, up to MAX_LENGTH_RETRIES times.
  let lengthRetries = 0;
  while (
    compile.compiled
    && compile.lengthGate?.checked
    && compile.lengthGate.valid === false
    && lengthRetries < MAX_LENGTH_RETRIES
  ) {
    lengthRetries += 1;
    const retryPrompt = buildCoverLetterLengthRetryPrompt({
      previousBody: currentBodyText,
      lengthGate: compile.lengthGate,
      jdText,
      company: job.company,
      role: job.title,
    });
    const retryResult = await callModel({
      userId, systemPrompt: retryPrompt.systemPrompt, userMessage: retryPrompt.userMessage, tier: 'premium',
    });
    totalCostUsd += estimateCostUsd(retryResult.model, retryResult.usage) ?? 0;

    const retryPatches = parsePatches(retryResult.text);
    const retryBodyPatch = retryPatches.find((p) => p.id === 'body');
    if (!retryBodyPatch) {
      throw new StructuringError('length retry did not return a "body" patch');
    }

    const retryGuardrail = checkNoFabrication(retryBodyPatch.text, skillGaps.gap);
    if (!retryGuardrail.ok) {
      throw new FabricationGuardrailError(retryGuardrail.violations);
    }

    currentBodyText = retryBodyPatch.text;
    await saveDirectoryFiles(outRelDir, [
      { name: 'body.tex', buffer: Buffer.from(currentBodyText, 'utf-8') },
    ]);
    compile = await compileBundleOnly(outRelDir);
  }

  if (compile.compiled) {
    compile.pdfDocument = await storeCompiledPdf(userId, applicationId, compile.pdfPath);
  }

  return {
    document,
    infoFieldsPatched: patches.filter((p) => p.id !== 'body').length,
    bodyPatched: Boolean(bodyPatch),
    model,
    costUsd: totalCostUsd,
    lengthRetries,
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
 * Compiles the tailored bundle's main.tex in place (the bundle already lives
 * in real storage — no temp-dir round trip needed, unlike run-cv-tailor.mjs's
 * single-file case) and, on success, runs the length gate
 * (check-letter-length.mjs, invoked as a subprocess — it isn't import-guarded
 * like generate-latex.mjs/generate-pdf.mjs are). A missing LaTeX engine or
 * missing pdfinfo (the length gate's own optional dependency) are both real,
 * expected conditions, reported honestly rather than blocking.
 *
 * Deliberately does NOT create a `documents` row for the compiled PDF —
 * split out from the original single function (D19 continuation,
 * server/DECISIONS.md) so tailorCoverLetterForApplication's length-gate
 * retry loop can compile-and-check repeatedly without leaving orphaned
 * intermediate PDF rows behind; only the final attempt gets persisted.
 */
async function compileBundleOnly(relDir) {
  const absDir = resolveStoragePath(relDir);
  const mainTexPath = join(absDir, 'main.tex');
  const mainTexContent = await readFile(mainTexPath, 'utf-8');
  const pdfPath = join(absDir, 'cover-letter.pdf');

  const report = await compileLatexFile(mainTexPath, mainTexContent, pdfPath, true);
  if (!report.compiled) {
    return { compiled: false, error: report.compileError || (report.issues || []).join('; ') || 'unknown error' };
  }

  const lengthGate = await runLengthGate(pdfPath);
  return { compiled: true, pdfPath, pageCount: report.pdf?.pageCount, lengthGate };
}

/** Persists an already-compiled PDF (compileBundleOnly's output) as a real `documents` row. */
async function storeCompiledPdf(userId, applicationId, pdfPath) {
  const pdfBuffer = await readFile(pdfPath);
  const pdfDocId = randomUUID();
  const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
  await saveFile(storageRelPath, pdfBuffer);
  return createDocument(userId, {
    id: pdfDocId,
    applicationId,
    kind: 'cover_letter',
    format: 'pdf',
    fileUrl: storageRelPath,
  });
}

async function runLengthGate(pdfPath) {
  const scriptPath = resolve(REPO_ROOT, 'check-letter-length.mjs');
  try {
    const { stdout } = await execFileAsync(process.execPath, [scriptPath, pdfPath], { timeout: 30_000 });
    return JSON.parse(stdout);
  } catch (err) {
    // The script exits non-zero when the letter fails the length convention
    // (still prints valid JSON on stdout) — Node attaches stdout to the
    // rejection in that case, so recover the real result instead of treating
    // every non-zero exit as an unreadable failure.
    if (err.stdout) {
      try { return JSON.parse(err.stdout); } catch { /* fall through */ }
    }
    return { checked: false, reason: `length gate failed to run: ${err.message}` };
  }
}

/**
 * Mirrors run-cv-tailor.mjs's attachUploadedCvPdf: copies the canonical
 * PDF's bytes into a new per-application document (never points at the
 * canonical file directly) so an application's attached letter never
 * silently changes if the user re-uploads a different canonical PDF later.
 */
async function attachUploadedCoverLetterPdf(userId, applicationId, canonical) {
  const buffer = await readStoredFile(canonical.fileUrl);
  const pdfDocId = randomUUID();
  const storageRelPath = `${userId}/${applicationId}/${pdfDocId}.pdf`;
  await saveFile(storageRelPath, buffer);
  const pdfDocument = await createDocument(userId, {
    id: pdfDocId, applicationId, kind: 'cover_letter', format: 'pdf_uploaded', fileUrl: storageRelPath,
  });

  return {
    document: pdfDocument,
    tailored: false,
    reason: 'canonical cover letter is a ready-made PDF you uploaded as-is — nothing to personalize, attached unchanged',
    infoFieldsPatched: 0,
    bodyPatched: false,
    model: null,
    costUsd: 0,
    compile: { compiled: true, pdfDocument },
  };
}
