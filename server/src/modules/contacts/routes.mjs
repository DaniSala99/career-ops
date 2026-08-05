import { requireAuth } from '../auth/require-auth.mjs';
import { getContactLookup } from './repo.mjs';
import { findContactForApplication, ApplicationNotFoundError } from './find-contact.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET/POST /contacts/:applicationId — the "Trova contatto" action. Scoped by
 * (userId, applicationId) via getApplicationWithJob inside
 * findContactForApplication/getContactLookup, same ownership pattern as
 * modules/applications/repo.mjs (another user's application 404s exactly
 * like one that doesn't exist).
 */
export default async function contactsRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApplicationNotFoundError) {
      reply.code(404);
      return reply.send({ error: 'application not found' });
    }
    app.log.error({ err }, 'contacts request failed');
    reply.code(500);
    reply.send({ error: 'contact lookup failed' });
  });

  app.get('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    const row = await getContactLookup(request.userId, request.params.applicationId);
    if (!row) {
      reply.code(404);
      return { error: 'no contact found yet for this application — POST to this URL to run a lookup' };
    }
    return row;
  });

  // Re-running replaces the prior result (upsert on applicationId) — same
  // "re-analyze on demand" shape as POST /apply-analysis/:jobId.
  app.post('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return findContactForApplication(request.userId, request.params.applicationId);
  });
}
