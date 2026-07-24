import { eq } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { applicantProfiles } from '../../db/schema.mjs';

/** Never null in practice for a UI's sake — returns a row of nulls/defaults if the user hasn't saved one yet, rather than 404ing a screen that just wants to show empty fields. */
export async function getApplicantProfile(userId) {
  const [row] = await db.select().from(applicantProfiles).where(eq(applicantProfiles.userId, userId)).limit(1);
  return row ?? {
    userId, phone: null, linkedinUrl: null, githubUrl: null, portfolioUrl: null,
    location: null, workAuthorization: null, noticePeriodDays: null, customAnswers: [],
  };
}

export async function upsertApplicantProfile(userId, patch) {
  const [row] = await db
    .insert(applicantProfiles)
    .values({ userId, ...patch })
    .onConflictDoUpdate({ target: applicantProfiles.userId, set: { ...patch, updatedAt: new Date() } })
    .returning();
  return row;
}
