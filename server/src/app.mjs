import { pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import { config } from './config.mjs';
import { checkDatabaseConnection, closeDatabaseConnection } from './db/client.mjs';
import { checkRedisConnection, closeRedisConnection } from './redis.mjs';
import scanRoutes from './modules/scan/routes.mjs';
import livenessRoutes from './modules/liveness/routes.mjs';
import { closeHeadlessBrowser } from './lib/headless-browser.mjs';
import evaluateRoutes from './modules/evaluate/routes.mjs';
import authRoutes from './modules/auth/routes.mjs';
import searchProfilesRoutes from './modules/search-profiles/routes.mjs';
import swipesRoutes from './modules/swipes/routes.mjs';
import swipeActionsRoutes from './modules/swipes/actions-routes.mjs';
import emailEventsRoutes from './modules/email-events/routes.mjs';
import applicationsRoutes from './modules/applications/routes.mjs';
import settingsRoutes from './modules/settings/routes.mjs';
import analyticsRoutes from './modules/analytics/routes.mjs';
import applyAnalysisRoutes from './modules/apply-analysis/routes.mjs';
import tailorRoutes from './modules/tailor/routes.mjs';
import applicantProfileRoutes from './modules/applicant-profile/routes.mjs';
import applyRoutes from './modules/apply/routes.mjs';
import chatRoutes from './modules/chat/routes.mjs';
import pipelineRoutes from './modules/pipeline/routes.mjs';
import contactsRoutes from './modules/contacts/routes.mjs';

export function buildApp() {
  const app = Fastify({
    logger: {
      level: config.isProduction ? 'info' : 'debug',
      transport: config.isProduction ? undefined : { target: 'pino-pretty' },
    },
  });

  // credentials: true — session cookies from a future browser frontend need
  // to cross origins; no behavior change for curl/non-cookie clients.
  app.register(cors, { origin: !config.isProduction, credentials: true });
  // Uploads are the user's own .tex CV / cover-letter bundle (Fase 6, D8 in
  // DECISIONS.md) — small text files plus at most a small signature image,
  // never anything resembling a large binary, hence the modest byte cap.
  app.register(multipart, { limits: { fileSize: 5 * 1024 * 1024, files: 10 } });

  // Root-cause fix (D7.2/D10 continuation) for a bug class caught live
  // twice: any request carrying `content-type: application/json` with a
  // truly empty body (typical of a bodyless POST/DELETE) makes Fastify's
  // OWN default JSON parser throw FST_ERR_CTP_EMPTY_JSON_BODY
  // (node_modules/fastify/lib/content-type-parser.js: `if (body.length ===
  // 0) done(new FST_ERR_CTP_EMPTY_JSON_BODY())`) — independent of which
  // client sends the request. swipe-web's apiFetch wrapper was patched
  // twice already to always send '{}' (first for POST/PUT/PATCH, then
  // again for DELETE after the LLM-settings "Elimina" button hit the same
  // 500 a curl repro against `DELETE /search-profiles/:id` confirmed is
  // NOT client-specific) — patching every client forever is fragile
  // compared to fixing it once here: an empty body under this content-type
  // is treated as `{}`, matching what every route handler already expects
  // when a caller sends no fields to update/delete.
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (request, body, done) => {
    if (body.length === 0) {
      done(null, {});
      return;
    }
    try {
      done(null, JSON.parse(body));
    } catch (err) {
      err.statusCode = 400;
      done(err, undefined);
    }
  });

  app.get('/health', async (_request, reply) => {
    const checks = { db: 'unknown', redis: 'unknown' };

    try {
      await checkDatabaseConnection();
      checks.db = 'ok';
    } catch (err) {
      checks.db = 'error';
      app.log.error({ err }, 'health check: database unreachable');
    }

    try {
      await checkRedisConnection();
      checks.redis = 'ok';
    } catch (err) {
      checks.redis = 'error';
      app.log.error({ err }, 'health check: redis unreachable');
    }

    const healthy = checks.db === 'ok' && checks.redis === 'ok';
    reply.code(healthy ? 200 : 503);
    return { status: healthy ? 'ok' : 'degraded', checks };
  });

  app.register(authRoutes);
  app.register(scanRoutes, { prefix: '/scan' });
  app.register(livenessRoutes, { prefix: '/liveness' });
  app.register(evaluateRoutes, { prefix: '/evaluate' });
  app.register(searchProfilesRoutes, { prefix: '/search-profiles' });
  app.register(swipesRoutes, { prefix: '/swipes' });
  app.register(swipeActionsRoutes, { prefix: '/digest-actions' }); // public — token-gated, see actions-routes.mjs
  app.register(emailEventsRoutes, { prefix: '/email-events' });
  app.register(applicationsRoutes, { prefix: '/applications' });
  app.register(settingsRoutes, { prefix: '/me' });
  app.register(analyticsRoutes, { prefix: '/analytics' });
  app.register(applyAnalysisRoutes, { prefix: '/apply-analysis' });
  app.register(contactsRoutes, { prefix: '/contacts' });
  app.register(tailorRoutes, { prefix: '/tailor' });
  app.register(applicantProfileRoutes, { prefix: '/me/applicant-profile' });
  app.register(applyRoutes, { prefix: '/apply' });
  app.register(chatRoutes, { prefix: '/chat' });
  app.register(pipelineRoutes, { prefix: '/pipeline' });

  app.addHook('onClose', async () => {
    await Promise.all([closeDatabaseConnection(), closeRedisConnection(), closeHeadlessBrowser()]);
  });

  return app;
}

async function start() {
  const app = buildApp();
  try {
    await app.listen({ port: config.port, host: config.host });
  } catch (err) {
    app.log.error(err);
    process.exit(1);
  }
}

// Only auto-start when run directly (node src/app.mjs), not when imported by tests.
// pathToFileURL handles platform differences correctly (Windows file:// URLs use
// a third slash before the drive letter, e.g. file:///C:/..., which a naive
// string template does not produce).
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  start();
}
