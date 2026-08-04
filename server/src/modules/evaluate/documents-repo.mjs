import { and, desc, eq, inArray, isNull } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { documents } from '../../db/schema.mjs';

export class CvNotFoundError extends Error {
  constructor(userId) {
    super(`no canonical CV document found for user ${userId} — upload one first (see modules/tailor's CV upload endpoints: /tailor/cv/upload, /tailor/cv/upload-zip, /tailor/cv/upload-pdf)`);
    this.name = 'CvNotFoundError';
  }
}

/**
 * A canonical CV exists, but it's a ready-made PDF uploaded as-is (D8's
 * "path (a)", format='pdf_uploaded', content=null — see
 * modules/tailor/run-cv-tailor.mjs's uploadCanonicalCvPdf). Evaluation,
 * pipeline pre-scoring, apply-email drafting, and chat all need actual CV
 * *text* (either for an LLM prompt or jd-skill-gap.mjs's classification),
 * which a PDF-as-is CV doesn't have — same "guard once, fail clearly, never
 * let null propagate into a prompt" pattern already used for the cover
 * letter's own guardrail cross-check against a PDF canonical CV. Extends
 * CvNotFoundError so every existing `instanceof CvNotFoundError` handler
 * (chat/routes.mjs, evaluate/routes.mjs, tailor/routes.mjs,
 * pipeline/run-user-pipeline.mjs) keeps working unchanged.
 */
export class CvHasNoTextContentError extends CvNotFoundError {
  constructor(userId) {
    super(userId);
    this.message = `canonical CV for user ${userId} is a PDF uploaded as-is (no extractable text) — this feature needs a .tex or zip-project CV with readable content; upload one via /tailor/cv/upload or /tailor/cv/upload-zip`;
    this.name = 'CvHasNoTextContentError';
  }
}

// 'markdown' is the pre-D8 canonical shape (still produced by
// scripts/seed-dev-user.mjs for the seeded dev user, kept for backward
// compatibility); 'latex' and 'pdf_uploaded' are D8's real upload paths
// (modules/tailor) — see the cvFormatEnum comment in schema.mjs.
const CANONICAL_CV_FORMATS = ['markdown', 'latex', 'pdf_uploaded'];

/**
 * Returns the user's canonical (non-tailored) CV: kind='cv',
 * applicationId=null, any of CANONICAL_CV_FORMATS. See schema.mjs's
 * documents table comment.
 *
 * @param {string} userId
 * @returns {Promise<object>} the document row
 * @throws {CvNotFoundError} no canonical CV at all
 * @throws {CvHasNoTextContentError} canonical CV exists but is a PDF-as-is (no text)
 */
export async function getCanonicalCv(userId) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.kind, 'cv'),
      inArray(documents.format, CANONICAL_CV_FORMATS),
      isNull(documents.applicationId),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);

  if (!row) throw new CvNotFoundError(userId);
  if (row.format === 'pdf_uploaded') throw new CvHasNoTextContentError(userId);
  return row;
}
