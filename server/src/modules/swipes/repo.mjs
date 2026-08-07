import { and, desc, eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { swipes } from '../../db/schema.mjs';
import { createApplication } from '../applications/repo.mjs';
import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';
import { triggerApplyAnalysis } from '../apply-analysis/trigger.mjs';
import { triggerChatSeed } from '../chat/seed.mjs';
import { triggerAutoTailoring } from '../tailor/auto-trigger.mjs';

export async function getSwipeByUserAndJob(userId, jobId) {
  const [row] = await db
    .select()
    .from(swipes)
    .where(and(eq(swipes.userId, userId), eq(swipes.jobId, jobId)))
    .limit(1);
  return row ?? null;
}

/**
 * Idempotent by design: a second swipe on the same (userId, jobId) returns
 * the existing row instead of inserting a duplicate — this is what makes a
 * re-clicked digest link ("monouso" in practice) safe to click twice.
 *
 * A right swipe ("mi interessa") also tracks the job as an application
 * (roadmap Fase 4.2: "Swipe destra = Mi interessa -> entra nella coda di
 * preparazione"). Centralized here — not in each caller — so every client
 * that can produce a swipe gets the same outcome for the same gesture: this
 * app's own `POST /swipes`, and the digest's one-click link
 * (`mail/actions-routes.mjs`). Previously this lived only in swipe-web's
 * frontend, which meant liking a job from the digest email created a swipe
 * but never an application — see server/DECISIONS.md D5 for the
 * inconsistency this closes. (The swipe UI itself is binary now — D17,
 * `server/DECISIONS.md`, supersedes the earlier four-way right/left/up/save
 * gesture set — but this function still only branches on `direction ===
 * 'right'`, since `up` can no longer reach it once the client-side and
 * `swipes/routes.mjs` validation both stopped producing/accepting it.)
 *
 * Runs only on the first insert, never on the idempotent-return path above: a
 * swipe's direction never changes after the fact, so if an application was
 * going to be created for it, it already was, the first time.
 *
 * A right swipe also kicks off the Fase 5 apply-analysis classifier
 * (`apply-analysis/trigger.mjs`) — fire-and-forget, never awaited, so a
 * multi-second Playwright form inspection never slows down this response.
 * Centralized here for the same reason as the application-creation above:
 * every client that can produce a swipe (this app, the digest's one-click
 * link) gets the analysis triggered the same way.
 *
 * Also seeds this application's chat (`chat/seed.mjs`, D7.3/D9) with a
 * zero-cost opening message reusing the evaluation already fetched below,
 * and — since D17 — fires CV + cover letter tailoring automatically
 * (`tailor/auto-trigger.mjs`), reversing D9's earlier "always a deliberate,
 * user-initiated action" stance per explicit user request. All three
 * (apply-analysis, chat seed, auto-tailoring) are fire-and-forget.
 *
 * @returns {Promise<object>} the swipe row, plus `application` when one was
 *   just created (right only — never present on left or on a repeat call
 *   for an existing swipe).
 */
export async function createSwipe({ userId, jobId, direction, reason }) {
  const existing = await getSwipeByUserAndJob(userId, jobId);
  if (existing) return existing;

  const [row] = await db.insert(swipes).values({ userId, jobId, direction, reason: reason ?? null }).returning();

  if (row && direction === 'right') {
    const evaluation = await getEvaluationByUserAndJob(userId, jobId);
    const { row: application } = await createApplication(userId, { jobId, evaluationId: evaluation?.id ?? null });
    triggerApplyAnalysis(jobId);
    triggerChatSeed(userId, application.id, jobId);
    triggerAutoTailoring(userId, application.id);
    return { ...row, application };
  }

  return row;
}

export async function listSwipes(userId) {
  return db.select().from(swipes).where(eq(swipes.userId, userId)).orderBy(desc(swipes.createdAt));
}
