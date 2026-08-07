#!/usr/bin/env node
// One-off reset of the dev user's test data (D17, server/DECISIONS.md) — run
// once after verifying the binary-swipe + auto-tailoring change, so testing
// can restart clean instead of mixing in swipes/applications/chat history
// from the old four-way (left/right/up/save) swipe model.
//
// Scoped to the dev user's own rows for every user-owned table, plus the
// global apply_analyses table (keyed by jobId, not userId — regenerates
// itself automatically on the next right-swipe, so wiping it is harmless).
// Deliberately NOT touched: users (the account itself), search_profiles,
// llm_credentials/apollo_credentials (BYOK setup), applicant_profiles (form-
// filling data), jobs (shared/global scan data).
//
// Usage: npm run reset-dev-data

import { eq } from 'drizzle-orm';
import { db, closeDatabaseConnection } from '../src/db/client.mjs';
import {
  users,
  evaluations,
  swipes,
  applications,
  chatMessages,
  documents,
  contactLookups,
  applyAnalyses,
} from '../src/db/schema.mjs';

const DEV_EMAIL = 'dev@career-ops.local';

async function main() {
  const [user] = await db.select({ id: users.id }).from(users).where(eq(users.email, DEV_EMAIL)).limit(1);
  if (!user) {
    console.log(`No dev user (${DEV_EMAIL}) found — nothing to reset.`);
    return;
  }

  const userScoped = [
    ['chat_messages', chatMessages],
    ['contact_lookups', contactLookups],
    ['documents', documents],
    ['applications', applications],
    ['swipes', swipes],
    ['evaluations', evaluations],
  ];

  for (const [label, table] of userScoped) {
    const deleted = await db.delete(table).where(eq(table.userId, user.id)).returning({ id: table.id });
    console.log(`${label}: deleted ${deleted.length} row(s)`);
  }

  const deletedAnalyses = await db.delete(applyAnalyses).returning({ id: applyAnalyses.id });
  console.log(`apply_analyses (global): deleted ${deletedAnalyses.length} row(s)`);

  console.log('\nDone. Untouched: users, search_profiles, llm_credentials, apollo_credentials, applicant_profiles, jobs.');
}

main()
  .catch((err) => {
    console.error('reset-dev-data failed:', err);
    process.exitCode = 1;
  })
  .finally(() => closeDatabaseConnection());
