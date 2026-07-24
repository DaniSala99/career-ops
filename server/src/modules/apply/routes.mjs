import { requireAuth } from '../auth/require-auth.mjs';
import { readStoredFile } from '../../lib/file-storage.mjs';
import { prepareApplication, NotAutoClassifiedError, FormInspectionError } from './run-prepare.mjs';
import { getLatestApplyPreview } from './attachments-repo.mjs';
import { ApplicationNotFoundError } from '../tailor/errors.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fase 7 (one-click apply), scoped to "compile + preview, never submit" —
 * see server/DECISIONS.md D9. There is deliberately no submit/confirm route
 * anywhere in this module: the actual application is always sent by the
 * user themselves, on the real site, outside this app.
 *
 * POST /:applicationId/prepare — fills the real form (only mapped fields,
 *   never select/radio/checkbox, never a submit click), screenshots it,
 *   persists the result (documents, kind='apply_preview').
 * GET /:applicationId — the latest preview's field-by-field report.
 * GET /:applicationId/screenshot — the full-page screenshot (PNG).
 */
export default async function applyRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApplicationNotFoundError) {
      reply.code(404);
      return reply.send({ error: err.message });
    }
    if (err instanceof NotAutoClassifiedError) {
      reply.code(422);
      return reply.send({ error: err.message });
    }
    if (err instanceof FormInspectionError) {
      reply.code(502);
      return reply.send({ error: err.message });
    }
    app.log.error({ err }, 'apply request failed');
    reply.code(500);
    return reply.send({ error: 'apply preparation failed' });
  });

  app.post('/:applicationId/prepare', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    const { document, report } = await prepareApplication(request.userId, request.params.applicationId);
    return { documentId: document.id, report };
  });

  app.get('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    const preview = await getLatestApplyPreview(request.userId, request.params.applicationId);
    if (!preview) {
      reply.code(404);
      return { error: 'no preparation found for this application yet' };
    }
    return { documentId: preview.id, report: JSON.parse(preview.content), createdAt: preview.createdAt };
  });

  app.get('/:applicationId/screenshot', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    const preview = await getLatestApplyPreview(request.userId, request.params.applicationId);
    if (!preview) {
      reply.code(404);
      return { error: 'no preparation found for this application yet' };
    }
    const buffer = await readStoredFile(preview.fileUrl);
    reply.header('content-type', 'image/png');
    return reply.send(buffer);
  });
}
