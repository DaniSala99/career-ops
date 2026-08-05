import { requireAuth } from '../auth/require-auth.mjs';
import {
  uploadCanonicalCv,
  uploadCanonicalCvPdf,
  uploadCanonicalCvZip,
  tailorCvForApplication,
  UnsupportedLatexLayoutError,
  ZipTexCountError,
  StructuringError as CvStructuringError,
  FabricationGuardrailError as CvFabricationGuardrailError,
} from './run-cv-tailor.mjs';
import {
  uploadCanonicalCoverLetter,
  uploadCanonicalCoverLetterZip,
  uploadCanonicalCoverLetterPdf,
  tailorCoverLetterForApplication,
  MissingBundleFilesError,
  StructuringError as CoverLetterStructuringError,
  CandidateConstantPatchError,
  FabricationGuardrailError as CoverLetterFabricationGuardrailError,
} from './run-cover-letter-tailor.mjs';
import { ApplicationNotFoundError, InsufficientJdError, InvalidPdfError } from './errors.mjs';
import { listDocumentsForApplication, getDocument, getCanonicalDocument, CanonicalDocumentNotFoundError } from './documents-repo.mjs';
import { readStoredFile, readDirectoryFile } from '../../lib/file-storage.mjs';
import { InvalidZipError, DuplicateFilenameInZipError, ZipTooLargeError } from '../../lib/zip-extract.mjs';
import { detectFamily } from '../../../../lib/latex-content.mjs';
import { generateApplyEmailForApplication, NotAnEmailApplicationError, FabricationGuardrailError as EmailFabricationGuardrailError } from './run-apply-email.mjs';
import { LlmCredentialsMissingError, LlmModelNotConfiguredError } from '../llm/resolve.mjs';
import { CvNotFoundError } from '../evaluate/documents-repo.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fase 6 (document tailoring), rewritten (see server/DECISIONS.md D8): the
 * system never authors a CV or cover letter from scratch. The user uploads
 * their OWN .tex CV / LaTeX cover-letter bundle once as their canonical
 * document, and every application's "tailoring" patches ONLY the extracted
 * prose slots in place — never the preamble, macros, or layout — reusing
 * lib/latex-content.mjs and lib/letter-content.mjs (the exact mechanism
 * modes/latex-tex.md and modes/cover-letter-tex.md already use in the CLI)
 * unchanged.
 *
 * CV:
 *   POST /cv/upload — multipart, field "file" — validates the layout family
 *     (resumeSubheading/tabularx-itemize/luxsleekCV) and stores it canonical.
 *     UI surface removed from Settings (zip/PDF only, per explicit user
 *     request) — route kept for API/script use, see server/README.md.
 *   POST /cv/upload-zip — multipart, field "file" — a zip of the user's whole
 *     LaTeX project (exactly one .tex + any sibling assets: images, .cls,
 *     fonts). Extracted via lib/zip-extract.mjs, stored as a directory so
 *     tectonic/pdflatex's cwd-relative asset resolution just works at
 *     compile time. Same family validation as the plain upload.
 *   POST /cv/upload-pdf — multipart, field "file" — roadmap Fase 6.3's path
 *     (a): a ready-made PDF with nothing to tailor, stored canonical as-is.
 *   POST /:applicationId/cv — tailors the canonical .tex in place for one
 *     application (run-cv-tailor.mjs), compiles it, returns the result — or,
 *     if the canonical CV is a path-(a) PDF, just attaches it unchanged
 *     (`tailored: false` in the response, no LLM call). If the canonical came
 *     from a zip, sibling assets are copied alongside the patched cv.tex into
 *     a fresh per-application directory before compiling.
 *
 * Cover letter:
 *   POST /cover-letter/upload — multipart, fields "main"/"info"/"body" (+ any
 *     extra file parts as sibling assets, e.g. a signature image) — stores
 *     the bundle canonical. UI surface removed from Settings (zip/PDF only,
 *     per explicit user request) — route kept for API/script use.
 *   POST /cover-letter/upload-zip — multipart, field "file" — a zip
 *     containing main.tex/info.tex/body.tex (+ any sibling assets), same
 *     validation as the 3-field upload (422 if any of the three is missing).
 *   POST /cover-letter/upload-pdf — multipart, field "file" — the cover
 *     letter's own path-(a): a ready-made PDF, stored canonical as-is,
 *     mirroring the CV's upload-pdf.
 *   POST /:applicationId/cover-letter — tailors the bundle in place
 *     (run-cover-letter-tailor.mjs), compiles it, runs the length gate — or,
 *     if the canonical is a path-(a) PDF, just attaches it unchanged
 *     (`tailored: false`, no LLM call), same short-circuit as the CV.
 *
 * Both: GET /:applicationId lists every document (canonical + tailored +
 * pdf) for that application; GET /:applicationId/documents/:documentId/file
 * downloads a single-file (PDF) document. A tailored cover-letter bundle's
 * individual source files are fetched via the bundle-specific file route
 * below, since fileUrl there is a directory, not a single file.
 */
export default async function tailorRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApplicationNotFoundError || err instanceof CanonicalDocumentNotFoundError || err instanceof CvNotFoundError) {
      reply.code(404);
      return reply.send({ error: err.message });
    }
    if (
      err instanceof InsufficientJdError
      || err instanceof UnsupportedLatexLayoutError
      || err instanceof InvalidPdfError
      || err instanceof MissingBundleFilesError
      || err instanceof CvStructuringError
      || err instanceof CoverLetterStructuringError
      || err instanceof CandidateConstantPatchError
      || err instanceof CvFabricationGuardrailError
      || err instanceof CoverLetterFabricationGuardrailError
      || err instanceof EmailFabricationGuardrailError
      || err instanceof ZipTexCountError
      || err instanceof InvalidZipError
      || err instanceof DuplicateFilenameInZipError
      || err instanceof ZipTooLargeError
    ) {
      reply.code(422);
      return reply.send({ error: err.message, ...(err.violations ? { violations: err.violations } : {}) });
    }
    if (err instanceof LlmCredentialsMissingError || err instanceof LlmModelNotConfiguredError) {
      reply.code(422);
      return reply.send({ error: err.message });
    }
    if (err instanceof NotAnEmailApplicationError) {
      reply.code(409);
      return reply.send({ error: err.message });
    }
    if (err.statusCode === 413) {
      // @fastify/multipart's own limit error (app.mjs sets fileSize to 5MB)
      // — pass it through instead of falling into the generic 500 below,
      // which was swallowing the real reason for the failure.
      reply.code(413);
      return reply.send({ error: err.message });
    }
    app.log.error({ err }, 'tailor request failed');
    reply.code(500);
    return reply.send({ error: 'tailoring failed' });
  });

  app.get('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return listDocumentsForApplication(request.userId, request.params.applicationId);
  });

  app.get('/cv/canonical', async (request) => {
    const doc = await getCanonicalDocument(request.userId, 'cv');
    if (doc.format === 'pdf_uploaded') {
      // No text content to diff — the frontend's diff view only applies to
      // the tailorable .tex path (see swipe-web/README.md).
      return { id: doc.id, format: 'pdf_uploaded', createdAt: doc.createdAt };
    }
    return { id: doc.id, format: 'latex', content: doc.content, family: detectFamily(doc.content), createdAt: doc.createdAt };
  });

  app.get('/cover-letter/canonical', async (request) => {
    const doc = await getCanonicalDocument(request.userId, 'cover_letter');
    if (doc.format === 'pdf_uploaded') {
      return { id: doc.id, format: 'pdf_uploaded', createdAt: doc.createdAt };
    }
    const [infoTex, bodyTex] = await Promise.all([
      readDirectoryFile(doc.fileUrl, 'info.tex'),
      readDirectoryFile(doc.fileUrl, 'body.tex'),
    ]);
    return { id: doc.id, format: 'latex', infoTex: infoTex.toString('utf-8'), bodyTex: bodyTex.toString('utf-8'), createdAt: doc.createdAt };
  });

  app.post('/cv/upload', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a .tex file) is required' };
    }
    const buffer = await data.toBuffer();
    const result = await uploadCanonicalCv(request.userId, buffer.toString('utf-8'));
    reply.code(201);
    return result;
  });

  app.post('/cv/upload-pdf', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a PDF) is required' };
    }
    const buffer = await data.toBuffer();
    const document = await uploadCanonicalCvPdf(request.userId, buffer);
    reply.code(201);
    return { id: document.id, format: 'pdf_uploaded', createdAt: document.createdAt };
  });

  app.post('/cv/upload-zip', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a .zip of your LaTeX project) is required' };
    }
    const buffer = await data.toBuffer();
    const result = await uploadCanonicalCvZip(request.userId, buffer);
    reply.code(201);
    return result;
  });

  app.post('/:applicationId/cv', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return tailorCvForApplication(request.userId, request.params.applicationId);
  });

  app.post('/cover-letter/upload', async (request, reply) => {
    const files = [];
    for await (const part of request.parts()) {
      if (part.type !== 'file') continue;
      const buffer = await part.toBuffer();
      // "main"/"info"/"body" fields map to the fixed filenames the bundle
      // mechanics (lib/letter-content.mjs) expect; any other file field is
      // a sibling asset (e.g. a signature image) kept under its own
      // uploaded filename.
      const name = ['main', 'info', 'body'].includes(part.fieldname)
        ? `${part.fieldname}.tex`
        : part.filename;
      files.push({ name, buffer });
    }
    if (files.length === 0) {
      reply.code(400);
      return { error: 'multipart fields "main", "info", "body" (each a .tex file) are required, plus any optional sibling asset' };
    }
    const result = await uploadCanonicalCoverLetter(request.userId, files);
    reply.code(201);
    return result;
  });

  app.post('/cover-letter/upload-zip', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a .zip of your cover-letter bundle) is required' };
    }
    const buffer = await data.toBuffer();
    const result = await uploadCanonicalCoverLetterZip(request.userId, buffer);
    reply.code(201);
    return result;
  });

  app.post('/cover-letter/upload-pdf', async (request, reply) => {
    const data = await request.file();
    if (!data) {
      reply.code(400);
      return { error: 'multipart field "file" (a PDF) is required' };
    }
    const buffer = await data.toBuffer();
    const document = await uploadCanonicalCoverLetterPdf(request.userId, buffer);
    reply.code(201);
    return { id: document.id, format: 'pdf_uploaded', createdAt: document.createdAt };
  });

  app.post('/:applicationId/cover-letter', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return tailorCoverLetterForApplication(request.userId, request.params.applicationId);
  });

  app.get('/:applicationId/documents/:documentId/file', async (request, reply) => {
    const { applicationId, documentId } = request.params;
    if (!UUID_RE.test(applicationId) || !UUID_RE.test(documentId)) {
      reply.code(400);
      return { error: 'applicationId and documentId must be UUIDs' };
    }

    const document = await getDocument(request.userId, documentId);
    if (!document || document.applicationId !== applicationId || !document.fileUrl) {
      reply.code(404);
      return { error: 'document not found or has no downloadable file' };
    }
    if (document.format !== 'pdf' && document.format !== 'pdf_uploaded') {
      // A cover-letter bundle's fileUrl is a directory, not a single file —
      // use /documents/:documentId/bundle/:filename below for those.
      reply.code(400);
      return { error: 'this document is not a single downloadable file — see the bundle file route' };
    }

    const buffer = await readStoredFile(document.fileUrl);
    reply.header('content-type', 'application/pdf');
    reply.header('content-disposition', `attachment; filename="${document.kind}-${document.id}.pdf"`);
    return reply.send(buffer);
  });

  app.get('/:applicationId/documents/:documentId/bundle/:filename', async (request, reply) => {
    const { applicationId, documentId, filename } = request.params;
    if (!UUID_RE.test(applicationId) || !UUID_RE.test(documentId)) {
      reply.code(400);
      return { error: 'applicationId and documentId must be UUIDs' };
    }

    const document = await getDocument(request.userId, documentId);
    if (!document || document.applicationId !== applicationId || document.kind !== 'cover_letter' || document.format !== 'latex' || !document.fileUrl) {
      reply.code(404);
      return { error: 'bundle document not found' };
    }

    const buffer = await readDirectoryFile(document.fileUrl, filename);
    reply.header('content-type', filename.endsWith('.pdf') ? 'application/pdf' : 'application/x-tex');
    reply.header('content-disposition', `attachment; filename="${filename}"`);
    return reply.send(buffer);
  });

  // Application-email draft (D7.4, server/DECISIONS.md) — only valid for an
  // application whose Fase 5 verdict is 'email' (apply-analysis found a
  // mailto:/JD-address signal, no online form). No PDF route: an email
  // draft is meant to be copy-pasted into an email client, matching
  // modes/email.md's own "paste into an email client" framing, not
  // downloaded.
  app.post('/:applicationId/apply-email', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return generateApplyEmailForApplication(request.userId, request.params.applicationId);
  });
}
