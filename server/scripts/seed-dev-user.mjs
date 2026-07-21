#!/usr/bin/env node
// Seeds one fixed dev user (with a real password-hashed account, via
// better-auth) + their canonical CV document, so per-user modules can be
// exercised end-to-end without a signup UI. Idempotent: re-running finds
// the existing user instead of erroring.
//
// Usage: npm run seed:dev-user

import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { eq } from 'drizzle-orm';
import { db, closeDatabaseConnection } from '../src/db/client.mjs';
import { documents, users } from '../src/db/schema.mjs';
import { auth } from '../src/auth.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..', '..'); // server/scripts -> repo root
const DEV_EMAIL = 'dev@career-ops.local'; // better-auth's email validator rejects a bare 'dev@localhost' (no TLD)
// Local dev only — never used against a real deployment. Meets better-auth's
// default minimum password length (8 chars).
const DEV_PASSWORD = 'localdev12345';

const PLACEHOLDER_CV = `# CV

## Summary
Placeholder CV seeded by scripts/seed-dev-user.mjs — no root cv.md was found.
Replace this document's content with a real CV before trusting evaluation output.

## Experience
(none — placeholder)

## Skills
(none — placeholder)
`;

async function main() {
  let userId;
  try {
    const result = await auth.api.signUpEmail({
      body: { email: DEV_EMAIL, password: DEV_PASSWORD, name: 'Dev User' },
    });
    userId = result.user.id;
    console.log(`Created dev user (with password): ${userId}`);
  } catch (err) {
    // better-auth throws when the account already exists — fall back to a
    // direct lookup so re-running this script stays idempotent.
    const [existing] = await db.select().from(users).where(eq(users.email, DEV_EMAIL)).limit(1);
    if (!existing) throw err; // a real failure, not "already exists"
    userId = existing.id;
    console.log(`Found existing dev user: ${userId}`);
  }

  const [existingCv] = await db
    .select()
    .from(documents)
    .where(eq(documents.userId, userId))
    .limit(1);

  if (existingCv) {
    console.log(`Dev user already has a canonical CV document: ${existingCv.id}`);
  } else {
    const cvPath = join(ROOT, 'cv.md');
    const content = existsSync(cvPath) ? readFileSync(cvPath, 'utf-8') : PLACEHOLDER_CV;
    if (!existsSync(cvPath)) {
      console.warn('No root cv.md found — seeding a placeholder CV instead. Replace it before trusting evaluation output.');
    }
    const [doc] = await db
      .insert(documents)
      .values({ userId, kind: 'cv', format: 'markdown', content })
      .returning();
    console.log(`Created canonical CV document: ${doc.id}`);
  }

  console.log(`\nuserId=${userId}`);
  console.log(`\nSign in (saves the session cookie to dev-session.txt):\n  curl -c dev-session.txt -X POST http://localhost:3000/api/auth/sign-in/email \\\n    -H 'content-type: application/json' \\\n    -d '{"email": "${DEV_EMAIL}", "password": "${DEV_PASSWORD}"}'`);
  console.log(`\nThen evaluate a job using that session:\n  curl -b dev-session.txt -X POST http://localhost:3000/evaluate/<jobId> \\\n    -H 'content-type: application/json' \\\n    -d '{}'`);
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => closeDatabaseConnection());
