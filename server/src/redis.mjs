import Redis from 'ioredis';
import { config } from './config.mjs';

// Shared connection for BullMQ queues/workers (Fase 2) and any direct cache use.
export const redis = new Redis(config.redisUrl, {
  maxRetriesPerRequest: null, // required by BullMQ
});

const HEALTHCHECK_TIMEOUT_MS = 2000;

export async function checkRedisConnection() {
  // `maxRetriesPerRequest: null` (required by BullMQ) makes ioredis retry a
  // disconnected PING forever instead of rejecting — race it against a short
  // timeout so a down Redis reports "degraded" quickly instead of hanging /health.
  const timeout = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('Redis health check timed out')), HEALTHCHECK_TIMEOUT_MS);
  });

  const pong = await Promise.race([redis.ping(), timeout]);
  if (pong !== 'PONG') throw new Error(`unexpected Redis PING reply: ${pong}`);
}

export async function closeRedisConnection() {
  await redis.quit();
}
