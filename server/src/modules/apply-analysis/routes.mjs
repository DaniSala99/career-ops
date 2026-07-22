import { requireAuth } from '../auth/require-auth.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import { getApplyAnalysis } from './repo.mjs';
import { analyzeJobApplication } from './classify.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The Fase 5 auto/assisted/manual classifier. Not user-scoped (unlike most
 * other routes here) — apply_analyses is keyed by jobId alone (schema.mjs),
 * since the form structure is a property of the job/ATS, identical for every
 * user. Still behind requireAuth like every other route in this app; the
 * lack of user-scoping is a data-model property, not an auth gap.
 */
export default async function applyAnalysisRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'apply-analysis request failed');
    reply.code(500);
    reply.send({ error: 'apply analysis failed' });
  });

  app.get('/:jobId', async (request, reply) => {
    if (!UUID_RE.test(request.params.jobId)) {
      reply.code(400);
      return { error: 'jobId must be a UUID' };
    }
    const row = await getApplyAnalysis(request.params.jobId);
    if (!row) {
      reply.code(404);
      return { error: 'no analysis yet for this job — POST to this URL to run one' };
    }
    return row;
  });

  // Re-running replaces the prior verdict (upsert on jobId) — useful if a
  // company changes its ATS form, or the first pass's inspection failed.
  app.post('/:jobId', async (request, reply) => {
    if (!UUID_RE.test(request.params.jobId)) {
      reply.code(400);
      return { error: 'jobId must be a UUID' };
    }
    const job = await getJobById(request.params.jobId);
    if (!job) {
      reply.code(404);
      return { error: 'job not found' };
    }
    return analyzeJobApplication(job);
  });
}
