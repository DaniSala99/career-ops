import { requireAuth } from '../auth/require-auth.mjs';
import { listEmailEvents } from './repo.mjs';

/** GET /email-events?limit=20 — digests sent + replies classified for the authenticated user. */
export default async function emailEventsRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.get('/', async (request, reply) => {
    const limit = Number(request.query?.limit ?? 20);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
      reply.code(400);
      return { error: 'limit must be an integer between 1 and 100' };
    }
    return listEmailEvents(request.userId, { limit });
  });
}
