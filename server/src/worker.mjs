import { pathToFileURL } from 'node:url';
import { Worker } from 'bullmq';
import { config } from './config.mjs';
import { redis } from './redis.mjs';
import { closeDatabaseConnection } from './db/client.mjs';
import { QUEUE_NAME, bootstrapSchedulers, closeQueue } from './modules/pipeline/queue.mjs';
import processPipelineJob from './modules/pipeline/processor.mjs';

export function buildWorker() {
  const worker = new Worker(QUEUE_NAME, processPipelineJob, {
    connection: redis,
    concurrency: config.pipeline.workerConcurrency,
  });

  worker.on('completed', (job, result) => {
    console.log(`[worker] completed ${job.name} (${job.id})`, JSON.stringify(result));
  });
  worker.on('failed', (job, err) => {
    console.error(`[worker] failed ${job?.name} (${job?.id}):`, err);
  });
  worker.on('error', (err) => {
    console.error('[worker] error:', err);
  });

  return worker;
}

async function start() {
  const worker = buildWorker();
  const bootstrap = await bootstrapSchedulers();
  console.log('[worker] schedulers bootstrapped:', JSON.stringify(bootstrap));

  const shutdown = async () => {
    console.log('[worker] shutting down...');
    await worker.close();
    await Promise.all([closeQueue(), closeDatabaseConnection(), redis.quit()]);
    process.exit(0);
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

// Only auto-start when run directly (node src/worker.mjs), not when imported by tests.
if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  start();
}
