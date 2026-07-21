import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { documents } from '../../db/schema.mjs';

export class CvNotFoundError extends Error {
  constructor(userId) {
    super(`no canonical CV document found for user ${userId} — there is no CV-upload endpoint yet, seed one directly (see scripts/seed-dev-user.mjs)`);
    this.name = 'CvNotFoundError';
  }
}

/**
 * Returns the user's canonical (non-tailored) CV: kind='cv', format='markdown',
 * applicationId=null. See schema.mjs's documents table comment.
 *
 * @param {string} userId
 * @returns {Promise<object>} the document row
 * @throws {CvNotFoundError}
 */
export async function getCanonicalCv(userId) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.kind, 'cv'),
      eq(documents.format, 'markdown'),
      isNull(documents.applicationId),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);

  if (!row) throw new CvNotFoundError(userId);
  return row;
}
