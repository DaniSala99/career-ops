import {
  and, desc, eq, inArray, isNull,
} from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { documents } from '../../db/schema.mjs';

/**
 * Every document for one application (schema.mjs: applicationId non-null =
 * tailored, not canonical), newest first — an application can accumulate
 * more than one tailoring pass (e.g. a re-run after the JD changed), and
 * this app never deletes an old one implicitly.
 */
export async function listDocumentsForApplication(userId, applicationId) {
  return db
    .select()
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.applicationId, applicationId)))
    .orderBy(desc(documents.createdAt));
}

export async function createDocument(userId, { id, applicationId = null, kind, format, content = null, fileUrl = null }) {
  const [row] = await db
    .insert(documents)
    // Only spread `id` when the caller supplies one (needed up front to
    // compute a storage path before the insert) — an explicit `id: undefined`
    // risks overriding the column's defaultRandom() with a literal NULL
    // depending on the driver, so it's simplest to never pass the key at all
    // in the common case.
    .values({ ...(id ? { id } : {}), userId, applicationId, kind, format, content, fileUrl })
    .returning();
  return row;
}

/**
 * Scoped lookup for one document — same (id, userId) pattern as
 * applications/repo.mjs's getApplication, so another user's document 404s
 * exactly like one that doesn't exist (D1).
 */
export async function getDocument(userId, documentId) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(eq(documents.id, documentId), eq(documents.userId, userId)))
    .limit(1);
  return row ?? null;
}

export class CanonicalDocumentNotFoundError extends Error {
  constructor(userId, kind) {
    super(`no canonical ${kind} document found for user ${userId} — upload one first (POST /tailor/${kind === 'cv' ? 'cv' : 'cover-letter'}/upload)`);
    this.name = 'CanonicalDocumentNotFoundError';
  }
}

// CV canonical documents come in two mutually-exclusive shapes: a
// tailorable `.tex` upload (format='latex') or a ready-made PDF the user
// wants attached as-is, no tailoring attempted (format='pdf_uploaded' —
// roadmap Fase 6.3's path (a), see run-cv-tailor.mjs's
// attachUploadedCvPdf). Cover letters now also support a PDF-as-is
// canonical (format='pdf_uploaded') — same tradeoff as the CV's: no
// per-application info.tex/body.tex personalization is possible on that
// path, see run-cover-letter-tailor.mjs's attachUploadedCoverLetterPdf.
const CANONICAL_FORMATS_BY_KIND = { cv: ['latex', 'pdf_uploaded'], cover_letter: ['latex', 'pdf_uploaded'] };

/**
 * The user's canonical uploaded document (applicationId IS NULL) — the
 * per-user "source of truth" every application's tailoring starts from.
 * Whichever canonical CV was uploaded most recently wins if a user
 * switches between the two shapes (same "most recent row wins" pattern as
 * getLatestTailoredDocument below) — only one canonical CV is meaningful
 * at a time, product-wise.
 *
 * @param {string} userId
 * @param {'cv'|'cover_letter'} kind
 * @throws {CanonicalDocumentNotFoundError}
 */
export async function getCanonicalDocument(userId, kind) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.kind, kind),
      inArray(documents.format, CANONICAL_FORMATS_BY_KIND[kind]),
      isNull(documents.applicationId),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);
  if (!row) throw new CanonicalDocumentNotFoundError(userId, kind);
  return row;
}

/** Most recent tailored (applicationId-scoped) latex document of a given kind — the default source for a re-render/re-download when no documentId is given. */
export async function getLatestTailoredDocument(userId, applicationId, kind) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.applicationId, applicationId),
      eq(documents.kind, kind),
      eq(documents.format, 'latex'),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);
  return row ?? null;
}

/**
 * Most recent already-compiled PDF for an application (format 'pdf', from
 * compileTexAndStore, or 'pdf_uploaded', from the path-(a) as-is attach) —
 * used by consumers that need actual PDF bytes (e.g. modules/apply-execute's
 * form filler) rather than the LaTeX source. Never re-renders: if tailoring
 * hasn't produced a compiled PDF yet, this returns null and the caller
 * should ask for tailoring to run first, not attempt to render on the fly.
 */
export async function getLatestTailoredPdfDocument(userId, applicationId, kind) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.applicationId, applicationId),
      eq(documents.kind, kind),
      inArray(documents.format, ['pdf', 'pdf_uploaded']),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);
  return row ?? null;
}
