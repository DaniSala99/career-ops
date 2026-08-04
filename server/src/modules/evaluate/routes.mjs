import { evaluateJobForUser, JobNotFoundError, InsufficientJdError } from './run-evaluate.mjs';
import { CvNotFoundError } from './documents-repo.mjs';
import { MalformedReportError } from './parse-summary.mjs';
import { listTopEvaluations } from './evaluations-repo.mjs';
import { requireAuth } from '../auth/require-auth.mjs';
import { LlmCredentialsMissingError, LlmModelNotConfiguredError } from '../llm/resolve.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** POST /evaluate/:jobId — economy->premium LLM evaluation for one (user, job) pair. */
export default async function evaluateRoutes(app) {
  app.addHook('preHandler', requireAuth);

  // GET /evaluate?limit=10 — today's ranking (roadmap Fase 2 step 4): this
  // user's evaluations, highest score first, excluding already-swiped jobs.
  app.get('/', async (request, reply) => {
    const limit = Number(request.query?.limit ?? 10);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      reply.code(400);
      return { error: 'limit must be an integer between 1 and 100' };
    }
    return listTopEvaluations(request.userId, { limit });
  });

  app.post('/:jobId', async (request, reply) => {
    const { jobId } = request.params;
    const { jdText } = request.body ?? {};
    const userId = request.userId; // set by requireAuth — never trust a client-supplied userId

    if (!UUID_RE.test(jobId)) {
      reply.code(400);
      return { error: 'jobId must be a UUID' };
    }

    try {
      const result = await evaluateJobForUser(userId, jobId, { jdText });
      return result;
    } catch (err) {
      if (err instanceof JobNotFoundError || err instanceof CvNotFoundError) {
        reply.code(404);
        return { error: err.message };
      }
      if (err instanceof InsufficientJdError || err instanceof MalformedReportError) {
        reply.code(422);
        return { error: err.message };
      }
      if (err instanceof LlmCredentialsMissingError || err instanceof LlmModelNotConfiguredError) {
        reply.code(422);
        return { error: err.message };
      }
      // Never surface raw driver/query/API errors to the client — full
      // error goes to the server log; the client gets a generic 500.
      app.log.error({ err }, 'evaluation failed');
      reply.code(500);
      return { error: 'evaluation failed' };
    }
  });
}
