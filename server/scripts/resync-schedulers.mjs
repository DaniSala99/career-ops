#!/usr/bin/env node
// Re-syncs BullMQ job schedulers for every user without restarting the
// worker — needed because there's no settings route yet that calls
// bootstrapSchedulers() reactively when a user signs up or changes
// digestHour/timezone/digestEnabled (see server/README.md's modules/pipeline
// section). Run this after seeding/creating a user for local testing, or
// after a batch of signups in a real deployment.
//
// Usage: npm run resync-schedulers

import { bootstrapSchedulers, closeQueue } from '../src/modules/pipeline/queue.mjs';
import { closeDatabaseConnection } from '../src/db/client.mjs';
import { redis } from '../src/redis.mjs';

bootstrapSchedulers()
  .then((result) => console.log('Resynced schedulers:', result))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.all([closeQueue(), closeDatabaseConnection(), redis.quit()]);
  });
