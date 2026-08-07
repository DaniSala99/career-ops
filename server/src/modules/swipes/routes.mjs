import { z } from 'zod';
import { requireAuth } from '../auth/require-auth.mjs';
import { createSwipe, listSwipes } from './repo.mjs';
import { getDiscardInsights } from './insights.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Binary swipe only (D17, server/DECISIONS.md — supersedes D9): 'up'/'save'
// are no longer accepted from a client. The 'up'/'save' Postgres enum values
// stay valid at the DB type level for historical rows (see D17), but the app
// never writes them again.
const swipeSchema = z.object({
  jobId: z.string().regex(UUID_RE, 'jobId must be a UUID'),
  direction: z.enum(['left', 'right']),
  reason: z.string().max(2000).optional(),
}).strict();

/** POST/GET /swipes — the authenticated user's own discovery decisions. */
export default async function swipesRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.post('/', async (request, reply) => {
    const parsed = swipeSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    const row = await createSwipe({ userId: request.userId, ...parsed.data });
    reply.code(201);
    return row;
  });

  app.get('/', async (request) => {
    return listSwipes(request.userId);
  });

  // The Fase 4.3 feedback-loop signal — see insights.mjs for the thresholds.
  app.get('/insights', async (request) => {
    return getDiscardInsights(request.userId);
  });
}
