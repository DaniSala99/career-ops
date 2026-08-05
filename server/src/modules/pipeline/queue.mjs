import { Queue } from 'bullmq';
import { eq, and } from 'drizzle-orm';
import { redis } from '../../redis.mjs';
import { db } from '../../db/client.mjs';
import { users, accounts } from '../../db/schema.mjs';
import { config } from '../../config.mjs';

export const QUEUE_NAME = 'daily-pipeline';
export const GLOBAL_SCAN_SCHEDULER_ID = 'global-scan';
export const REVERSE_ATS_SCAN_SCHEDULER_ID = 'global-scan-reverse-ats';

export const queue = new Queue(QUEUE_NAME, { connection: redis });

const JOB_OPTS = { removeOnComplete: { count: 100 }, removeOnFail: { count: 500 } };

/** One fixed-schedule job that refreshes the shared `jobs` table (see run-scan.mjs). */
export async function upsertGlobalScanScheduler() {
  await queue.upsertJobScheduler(
    GLOBAL_SCAN_SCHEDULER_ID,
    { pattern: config.pipeline.scanCron },
    { name: 'global-scan', data: {}, opts: JOB_OPTS },
  );
}

/**
 * One fixed-schedule job that walks Greenhouse/Lever/Ashby/Workday's public
 * company directories and writes fresh postings into the same shared `jobs`
 * table (see run-scan-ats-full.mjs) — global, not per-user, same as
 * global-scan above (docs/superpowers/specs/2026-08-05-reverse-ats-scan-integration-design.md).
 */
export async function upsertReverseAtsScanScheduler() {
  await queue.upsertJobScheduler(
    REVERSE_ATS_SCAN_SCHEDULER_ID,
    { pattern: config.pipeline.reverseAtsScanCron },
    { name: 'global-scan-reverse-ats', data: {}, opts: JOB_OPTS },
  );
}

/**
 * One per-user job, cron built from that user's digestHour (local hour,
 * 0-23) + timezone (both on `users` — see schema.mjs). schedulerId = userId,
 * so re-running this for the same user updates the existing scheduler
 * instead of creating a duplicate (BullMQ upsert semantics).
 */
export async function upsertUserScheduler(user) {
  const pattern = `0 ${user.digestHour} * * *`;
  await queue.upsertJobScheduler(
    user.id,
    { pattern, tz: user.timezone },
    { name: 'user-evaluate', data: { userId: user.id }, opts: JOB_OPTS },
  );
}

export async function removeUserScheduler(userId) {
  await queue.removeJobScheduler(userId);
}

// Distinct schedulerId prefix — userId alone is already the 'user-evaluate'
// scheduler's id, this must not collide with it.
function gmailSchedulerId(userId) {
  return `gmail-${userId}`;
}

/** Only for users with a linked Google account (accounts.provider_id = 'google') — see modules/gmail. */
export async function upsertGmailIngestScheduler(user) {
  await queue.upsertJobScheduler(
    gmailSchedulerId(user.id),
    { pattern: config.google.gmailIngestCron },
    { name: 'gmail-ingest', data: { userId: user.id }, opts: JOB_OPTS },
  );
}

export async function removeGmailIngestScheduler(userId) {
  await queue.removeJobScheduler(gmailSchedulerId(userId));
}

/**
 * Registers the global scan scheduler + one scheduler per digest-enabled
 * user + one gmail-ingest scheduler per user who has actually linked a
 * Google account. Run once at worker startup (worker.mjs) and on demand via
 * scripts/resync-schedulers.mjs — there's no settings route yet that could
 * call this reactively when a user changes digestHour/timezone/digestEnabled
 * or links/unlinks Gmail (documented gap, see server/README.md's
 * modules/pipeline section).
 */
export async function bootstrapSchedulers() {
  await upsertGlobalScanScheduler();
  await upsertReverseAtsScanScheduler();

  const allUsers = await db.select().from(users);
  let scheduled = 0;
  let removed = 0;
  let gmailScheduled = 0;
  let gmailRemoved = 0;
  for (const user of allUsers) {
    if (user.digestEnabled) {
      await upsertUserScheduler(user);
      scheduled += 1;
    } else {
      await removeUserScheduler(user.id);
      removed += 1;
    }

    const [googleAccount] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.userId, user.id), eq(accounts.providerId, 'google')))
      .limit(1);
    if (googleAccount) {
      await upsertGmailIngestScheduler(user);
      gmailScheduled += 1;
    } else {
      await removeGmailIngestScheduler(user.id);
      gmailRemoved += 1;
    }
  }
  return { scheduled, removed, gmailScheduled, gmailRemoved, totalUsers: allUsers.length };
}

export async function closeQueue() {
  await queue.close();
}
