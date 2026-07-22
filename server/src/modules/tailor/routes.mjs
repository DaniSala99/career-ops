import { requireAuth } from '../auth/require-auth.mjs';
import { CvNotFoundError } from '../evaluate/documents-repo.mjs';
import {
  tailorCvForApplication,
  ApplicationNotFoundError,
  InsufficientJdError,
  FabricationGuardrailError,
} from './run-tailor.mjs';
import { listDocumentsForApplication } from './documents-repo.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fase 6 (document tailoring) — CV-only for now (roadmap's own "un canonico,
 * tre render": this produces the tailored canonical markdown; LaTeX/HTML/PDF
 * rendering of it is a separate, not-yet-built step). Scoped to one
 * application at a time (not one job): a tailored CV is meaningful only in
 * the context of a specific tracked application, unlike apply_analyses which
 * is a property of the job/ATS shared across users.
 */
export default async function tailorRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'tailor request failed');
    reply.code(500);
    reply.send({ error: 'tailoring failed' });
  });

  app.get('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return listDocumentsForApplication(request.userId, request.params.applicationId);
  });

  app.post('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }

    try {
      return await tailorCvForApplication(request.userId, request.params.applicationId);
    } catch (err) {
      if (err instanceof ApplicationNotFoundError || err instanceof CvNotFoundError) {
        reply.code(404);
        return { error: err.message };
      }
      if (err instanceof InsufficientJdError || err instanceof FabricationGuardrailError) {
        reply.code(422);
        return { error: err.message, ...(err.violations ? { violations: err.violations } : {}) };
      }
      app.log.error({ err }, 'tailoring failed');
      reply.code(500);
      return { error: 'tailoring failed' };
    }
  });
}
