import { getSessionFromRequest } from '../../auth.mjs';

/**
 * Fastify preHandler — rejects the request with 401 if there's no valid
 * session, otherwise sets `request.userId` for the route handler. Route
 * handlers must stop trusting a client-supplied userId once this guards
 * them (see modules/evaluate/routes.mjs for the pattern).
 *
 * Usage: app.post('/:jobId', { preHandler: requireAuth }, async (request, reply) => { ... })
 */
export async function requireAuth(request, reply) {
  const session = await getSessionFromRequest(request);
  if (!session) {
    reply.code(401);
    return reply.send({ error: 'unauthorized' });
  }
  request.userId = session.user.id;
}
