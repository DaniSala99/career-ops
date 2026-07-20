import { pathToFileURL } from 'node:url';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { config } from './config.mjs';
import { checkDatabaseConnection, closeDatabaseConnection } from './db/client.mjs';
import { checkRedisConnection, closeRedisConnection } from './redis.mjs';
import scanRoutes from './modules/scan/routes.mjs';
import livenessRoutes from './modules/liveness/routes.mjs';

export function buildApp() {
  const app = Fastify({
    logger: {
      level: config.isProduction ? 'info' : 'debug',
      transport: config.isProduction ? undefined : { target: 'pino-pretty' },
    },
  });

  app.register(cors, { origin: !config.isProduction });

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

  app.register(scanRoutes, { prefix: '/scan' });
  app.register(livenessRoutes, { prefix: '/liveness' });
  // Fase 1+ mount points — modules are added as they're built, not before.
  // app.register(import('./modules/evaluate/routes.mjs'), { prefix: '/evaluate' });
  // app.register(import('./modules/track/routes.mjs'), { prefix: '/applications' });

  app.addHook('onClose', async () => {
    await Promise.all([closeDatabaseConnection(), closeRedisConnection()]);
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
