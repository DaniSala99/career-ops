import { requireAuth } from '../auth/require-auth.mjs';
import { runDailyPipelineForUser } from './run-user-pipeline.mjs';

/**
 * Manual "run now" trigger for the authenticated user's own daily pipeline
 * (candidates -> liveness -> pre-score -> budget-gated evaluate -> digest).
 * The scheduled version (modules/pipeline/queue.mjs) only fires once a day
 * at the user's configured digestHour — this exists so a user testing the
 * app (or one who just changed their search profile) doesn't have to wait
 * for that cron. Runs the exact same function the BullMQ worker calls, so
 * it inherits the same budget cap and per-candidate error isolation; no
 * separate rate limit is added here beyond that existing daily spend cap.
 */
export default async function pipelineRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'pipeline run failed');
    reply.code(500);
    reply.send({ error: 'pipeline run failed' });
  });

  app.post('/run', async (request) => {
    return runDailyPipelineForUser(request.userId);
  });
}
