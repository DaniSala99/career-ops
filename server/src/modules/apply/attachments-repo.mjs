import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { documents } from '../../db/schema.mjs';
import { resolveStoragePath } from '../../lib/file-storage.mjs';

/**
 * Resolves the most recent compiled PDF (kind='cv'|'cover_letter') for one
 * application to a real filesystem path — Playwright's setInputFiles needs
 * an actual path on disk, not a documents row. Returns null when no PDF has
 * been compiled yet for this application (field-mapper.mjs treats that as
 * "skip this file field, nothing to attach", never a silent failure).
 */
export async function getLatestPdfPath(userId, applicationId, kind) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.applicationId, applicationId),
      eq(documents.kind, kind),
      eq(documents.format, 'pdf'),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);
  return row ? resolveStoragePath(row.fileUrl) : null;
}

/** Most recent prepareApplication result (documents row, kind='apply_preview') for an application, or null if never prepared. */
export async function getLatestApplyPreview(userId, applicationId) {
  const [row] = await db
    .select()
    .from(documents)
    .where(and(
      eq(documents.userId, userId),
      eq(documents.applicationId, applicationId),
      eq(documents.kind, 'apply_preview'),
    ))
    .orderBy(desc(documents.createdAt))
    .limit(1);
  return row ?? null;
}
