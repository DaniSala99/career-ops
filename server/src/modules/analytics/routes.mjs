import { requireAuth } from '../auth/require-auth.mjs';
import { getAnalyticsSummary } from './repo.mjs';

/** GET /analytics/summary — the authenticated user's own funnel/spend rollup (Fase 4 Analytics screen). */
export default async function analyticsRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.get('/summary', async (request) => {
    return getAnalyticsSummary(request.userId);
  });
}
