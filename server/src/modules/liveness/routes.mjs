import { checkAndUpdateJobLiveness, JobNotFoundError } from './check.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /liveness/:jobId — zero-token liveness check for one tracked job. */
export default async function livenessRoutes(app) {
  app.post('/:jobId', async (request, reply) => {
    const { jobId } = request.params;
    if (!UUID_RE.test(jobId)) {
      reply.code(400);
      return { error: 'jobId must be a UUID' };
    }
    try {
      const verdict = await checkAndUpdateJobLiveness(jobId);
      return verdict;
    } catch (err) {
      if (err instanceof JobNotFoundError) {
        reply.code(404);
        return { error: err.message };
      }
      // Never surface raw driver/query errors (e.g. Postgres unreachable) to
      // the client — they can carry SQL text and internal schema details.
      // Full error goes to the server log; the client gets a generic 500.
      app.log.error({ err }, 'liveness check failed');
      reply.code(500);
      return { error: 'liveness check failed' };
    }
  });
}
