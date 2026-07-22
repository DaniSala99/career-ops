import { eq, sql } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { applyAnalyses } from '../../db/schema.mjs';

// Per-JOB, not per-user (schema.mjs's own comment) — the form structure is a
// property of the job/ATS, identical for every user who might apply to it,
// unlike evaluations/swipes/applications which are per-user.

export async function getApplyAnalysis(jobId) {
  const [row] = await db.select().from(applyAnalyses).where(eq(applyAnalyses.jobId, jobId)).limit(1);
  return row ?? null;
}

/** Upserts on jobId (apply_analyses_job_unique) — re-analyzing a job replaces its prior verdict. */
export async function upsertApplyAnalysis(jobId, values) {
  const [row] = await db
    .insert(applyAnalyses)
    .values({ jobId, ...values })
    .onConflictDoUpdate({
      target: applyAnalyses.jobId,
      set: { ...values, analyzedAt: sql`now()` },
    })
    .returning();
  return row;
}
