import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { documents } from '../../db/schema.mjs';

/**
 * Every tailored document for one application (schema.mjs: applicationId
 * non-null = tailored, not canonical), newest first — an application can
 * accumulate more than one tailoring pass (e.g. a re-run after the JD
 * changed), and this app never deletes an old one implicitly.
 */
export async function listDocumentsForApplication(userId, applicationId) {
  return db
    .select()
    .from(documents)
    .where(and(eq(documents.userId, userId), eq(documents.applicationId, applicationId)))
    .orderBy(desc(documents.createdAt));
}

export async function createTailoredDocument(userId, applicationId, { kind, format, content }) {
  const [row] = await db
    .insert(documents)
    .values({ userId, applicationId, kind, format, content })
    .returning();
  return row;
}
