import { fromNodeHeaders } from 'better-auth/node';
import { auth } from '../../auth.mjs';

/**
 * Catch-all handler exposing better-auth's built-in HTTP surface
 * (/api/auth/sign-up/email, /api/auth/sign-in/email, /api/auth/sign-out,
 * /api/auth/get-session, ...). Converts the Fastify request into a Fetch
 * API Request, per better-auth's documented Fastify integration.
 */
export default async function authRoutes(app) {
  app.route({
    method: ['GET', 'POST'],
    url: '/api/auth/*',
    async handler(request, reply) {
      const url = new URL(request.url, `http://${request.headers.host}`);
      const headers = fromNodeHeaders(request.headers);
      const fetchRequest = new Request(url.toString(), {
        method: request.method,
        headers,
        ...(request.body ? { body: JSON.stringify(request.body) } : {}),
      });

      const response = await auth.handler(fetchRequest);
      reply.code(response.status);
      response.headers.forEach((value, key) => reply.header(key, value));
      return reply.send(response.body ? await response.text() : null);
    },
  });
}
