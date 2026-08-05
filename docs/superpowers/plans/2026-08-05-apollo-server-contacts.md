# Apollo Contact Discovery — Server + swipe-web Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A "Trova contatto" button on a Tracker card that finds one recruiter contact via Apollo.io (BYOK, per-user), and — only when Apollo returns a verified email — drafts a LinkedIn message and a cold email using that application's already-computed evaluation report as the only source of prose material (never a fresh, unchecked claim).

**Architecture:** New `server/src/modules/contacts/` module: `apollo-client.mjs` (HTTP, mirrors the CLI's `apollo-lookup.mjs` logic but a separate implementation per the design spec — no shared package between CLI and server), `contact-draft-prompt.mjs` + `find-contact.mjs` (LLM drafting via the existing `modules/llm/call-model.mjs` dispatcher, reusing `modules/tailor/guardrail.mjs`'s fabrication check), `repo.mjs` (credential CRUD reusing `modules/llm/crypto.mjs` verbatim, plus `contact_lookups` CRUD), `routes.mjs`. Apollo credential management (`/me/apollo-credential`) lives in the existing `modules/settings/routes.mjs`, mirroring exactly how today's `/me/llm-credentials` route lives there instead of inside `modules/llm/`.

**Tech Stack:** Fastify, Drizzle ORM/Postgres, native `fetch`, the existing multi-provider LLM dispatcher (`modules/llm`), React/TypeScript (`swipe-web/`).

## Global Constraints

- Apollo key encryption reuses `modules/llm/crypto.mjs`'s `encrypt`/`decrypt` verbatim — no new encryption code, no new env var (same `CREDENTIALS_ENCRYPTION_KEY`).
- "Trova contatto" is an explicit, user-triggered action only — never fired automatically on swipe (would spend Apollo credits on applications the user might discard).
- A contact is only ever persisted to `contact_lookups` when Apollo actually found one — a failed/no-match/no-quota lookup returns its reason directly in the API response and writes nothing to the DB.
- Draft generation (LinkedIn message + email) only runs when `emailVerified` is `true`, and only ever uses that application's own evaluation report (`evaluations.reportMarkdown`) as prose material — if no evaluation exists yet, the route still returns the found contact but with `drafts: null, reason: 'no_evaluation_report'`, never a drafted message built from nothing.
- Every drafted message passes `modules/tailor/guardrail.mjs`'s `checkNoFabrication` before being persisted or returned — reused unchanged, not reimplemented.
- Scope reduction vs. the CLI's `contacto` mode (documented, not hidden): the server only ever searches for **one** primary (recruiter) contact per application — no multi-persona sweep (recruiter/hiring-manager/peer/interviewer), matching the single "Trova contatto" button the design settled on.
- Every new server file gets a `node --check` entry appended to `server/package.json`'s `check` script (same convention every existing module file already follows there).
- No LinkedIn personal-account login/scraping anywhere in this module — out of scope per D11.1 (`server/DECISIONS.md`), unaffected by this work.

---

### Task 1: Schema — `apollo_credentials` + `contact_lookups`

**Files:**
- Modify: `server/src/db/schema.mjs`

**Interfaces:**
- Produces: `apolloCredentials` table (`userId` PK, `encryptedApiKey`, `createdAt`, `updatedAt`)
- Produces: `contactSourceEnum` (`'apollo' | 'manual'`)
- Produces: `contactLookups` table (`id`, `userId`, `applicationId`, `name`, `title`, `email`, `emailVerified`, `linkedinUrl`, `source`, `draftLinkedinMessage`, `draftEmailSubject`, `draftEmailBody`, `createdAt`), unique on `applicationId`
- Produces: `contactLookupsRelations`

- [ ] **Step 1: Add `contactSourceEnum` next to the other enums**

In `server/src/db/schema.mjs`, immediately after `llmProviderEnum` (schema.mjs:67):

```javascript
export const contactSourceEnum = pgEnum('contact_source', ['apollo', 'manual']);
```

- [ ] **Step 2: Add `apolloCredentials`, immediately after the `llmCredentials` table (schema.mjs:140, right before the "sessions / accounts / verifications" comment block)**

```javascript
// ── apollo_credentials ───────────────────────────────────────────────────
// Bring-your-own-key storage for the Apollo.io contact-lookup integration
// (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
// One row per user, no provider column — unlike llm_credentials there is
// only one provider here. Reuses modules/llm/crypto.mjs's encrypt/decrypt
// verbatim (same CREDENTIALS_ENCRYPTION_KEY, no new secret to provision).
export const apolloCredentials = pgTable('apollo_credentials', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  encryptedApiKey: text('encrypted_api_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
```

- [ ] **Step 3: Add `contactLookups`, immediately after the `applyAnalyses` table (schema.mjs:347, right before the "email_events" comment block)**

```javascript
// ── contact_lookups ──────────────────────────────────────────────────────
// One row per (user, application) — the recruiter contact Apollo found (if
// any) for that application's company, plus both drafted messages, so the
// UI never has to re-trigger the (credit-consuming) Apollo call just to
// redisplay them. Upsert-on-applicationId, same "re-running replaces the
// prior result" pattern as apply_analyses's upsert-on-jobId — see
// modules/apply-analysis/repo.mjs. Only ever inserted when Apollo actually
// found a contact; a failed/no-match/no-quota lookup is never persisted.
export const contactLookups = pgTable('contact_lookups', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  applicationId: uuid('application_id').notNull().references(() => applications.id, { onDelete: 'cascade' }),
  name: text('name'),
  title: text('title'),
  email: text('email'),
  emailVerified: boolean('email_verified').notNull().default(false),
  linkedinUrl: text('linkedin_url'),
  source: contactSourceEnum('source').notNull().default('apollo'),
  draftLinkedinMessage: text('draft_linkedin_message'),
  draftEmailSubject: text('draft_email_subject'),
  draftEmailBody: text('draft_email_body'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  applicationUnique: uniqueIndex('contact_lookups_application_unique').on(t.applicationId),
}));
```

- [ ] **Step 4: Add the relation and register it on `applicationsRelations`**

Immediately after `applicationsRelations` (schema.mjs:402):

```javascript
export const contactLookupsRelations = relations(contactLookups, ({ one }) => ({
  user: one(users, { fields: [contactLookups.userId], references: [users.id] }),
  application: one(applications, { fields: [contactLookups.applicationId], references: [applications.id] }),
}));
```

And add `contactLookups: many(contactLookups),` to the existing `applicationsRelations` object (alongside `documents: many(documents)` / `emailEvents: many(emailEvents)`).

- [ ] **Step 5: Generate and review the migration**

Run: `cd server && npm run db:generate`
Expected: a new `server/drizzle/NNNN_*.sql` file that **only** creates `apollo_credentials`, the `contact_source` enum, and `contact_lookups` — no unrelated ALTERs on existing tables. Read the generated file to confirm.

- [ ] **Step 6: Apply it against the real dev Postgres**

Run: `cd server && npm run db:migrate`
Expected: exits 0, no errors.

- [ ] **Step 7: `node --check` the modified file**

Run: `node --check server/src/db/schema.mjs`
Expected: no output, exit 0.

- [ ] **Step 8: Commit**

```bash
git add server/src/db/schema.mjs server/drizzle/
git commit -m "$(cat <<'EOF'
Add apollo_credentials + contact_lookups schema for Apollo contact discovery

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `modules/contacts/apollo-client.mjs` — Apollo HTTP client

**Files:**
- Create: `server/src/modules/contacts/apollo-client.mjs`

**Interfaces:**
- Produces: `export function buildSearchBody({ company, domain })` → `object`
- Produces: `export function pickPrimaryCandidate(people)` → candidate `object | null`
- Produces: `export function parseEnrichedContact(matchResponse)` → `{name, title, email, emailVerified, linkedinUrl} | null`
- Produces: `export async function lookupContact({ company, domain, apiKey, fetchImpl })` → `Promise<{contact: object|null, reason?: string}>` (consumed by Task 5's `find-contact.mjs`)

- [ ] **Step 1: Write the client**

```javascript
/**
 * Apollo.io HTTP client for the server's Apollo BYOK contact-discovery
 * feature (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
 * A separate implementation from the CLI's apollo-lookup.mjs by design (no
 * shared package between CLI and server) — but the same conceptual two
 * calls: People Search, then Email Enrichment for the single chosen
 * candidate only. Unlike the CLI (which searches recruiter/hiring-manager/
 * peer), the server only ever searches for one primary recruiter contact —
 * the "Trova contatto" button finds one contact, not a multi-persona sweep.
 */

const APOLLO_SEARCH_URL = 'https://api.apollo.io/v1/mixed_people/search';
const APOLLO_MATCH_URL = 'https://api.apollo.io/v1/people/match';

const RECRUITER_TITLES = ['Recruiter', 'Talent Acquisition', 'People Operations'];

export function buildSearchBody({ company, domain }) {
  const body = { person_titles: RECRUITER_TITLES, organization_name: company, page: 1, per_page: 5 };
  if (domain) body.q_organization_domains = domain;
  return body;
}

export function pickPrimaryCandidate(people) {
  if (!Array.isArray(people) || people.length === 0) return null;
  return people[0] ?? null;
}

/** Only Apollo's own 'verified' status is ever treated as a usable email — see apollo-lookup.mjs's identical rule on the CLI side. */
export function parseEnrichedContact(matchResponse) {
  const person = matchResponse?.person;
  if (!person) return null;
  return {
    name: person.name ?? null,
    title: person.title ?? null,
    email: person.email ?? null,
    emailVerified: person.email_status === 'verified',
    linkedinUrl: person.linkedin_url ?? null,
  };
}

async function callApollo(url, apiKey, body, fetchImpl) {
  return fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify(body),
  });
}

/**
 * Orchestrates search → pick → enrich, at most two Apollo calls, the
 * credit-consuming enrich call only for the single picked candidate. Never
 * throws for a "nothing found" outcome — always {contact: null, reason}.
 */
export async function lookupContact({ company, domain, apiKey, fetchImpl = fetch }) {
  let searchRes;
  try {
    searchRes = await callApollo(APOLLO_SEARCH_URL, apiKey, buildSearchBody({ company, domain }), fetchImpl);
  } catch {
    return { contact: null, reason: 'network_error' };
  }
  if (searchRes.status === 402 || searchRes.status === 429) return { contact: null, reason: 'quota_exceeded' };
  if (!searchRes.ok) return { contact: null, reason: `search_error_${searchRes.status}` };

  const searchJson = await searchRes.json();
  const candidate = pickPrimaryCandidate(searchJson.people);
  if (!candidate) return { contact: null, reason: 'no_match' };

  let matchRes;
  try {
    matchRes = await callApollo(APOLLO_MATCH_URL, apiKey, { id: candidate.id, reveal_personal_emails: false }, fetchImpl);
  } catch {
    return { contact: null, reason: 'network_error' };
  }
  if (matchRes.status === 402 || matchRes.status === 429) return { contact: null, reason: 'quota_exceeded' };
  if (!matchRes.ok) return { contact: null, reason: `enrich_error_${matchRes.status}` };

  const contact = parseEnrichedContact(await matchRes.json());
  return { contact, reason: contact ? undefined : 'no_match' };
}
```

- [ ] **Step 2: `node --check` the new file**

Run: `node --check server/src/modules/contacts/apollo-client.mjs`
Expected: no output, exit 0.

- [ ] **Step 3: Verify the pure logic with a throwaway fixture script (no real Apollo key needed)**

Write `$CLAUDE_JOB_DIR/tmp/verify-apollo-client.mjs` (ephemeral, not committed — same monkey-patch-`fetch` technique already used to verify the CV budget retry-loop):

```javascript
import { lookupContact } from '/workspaces/career-ops/server/src/modules/contacts/apollo-client.mjs';

function fakeFetch(scenario) {
  return async (url) => {
    if (url.includes('mixed_people/search')) {
      if (scenario === 'no_match') return { ok: true, status: 200, json: async () => ({ people: [] }) };
      if (scenario === 'quota') return { ok: false, status: 429, json: async () => ({}) };
      return { ok: true, status: 200, json: async () => ({ people: [{ id: 'p1' }] }) };
    }
    if (url.includes('people/match')) {
      if (scenario === 'verified') return { ok: true, status: 200, json: async () => ({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', email_status: 'verified', linkedin_url: 'https://linkedin.com/in/jane' } }) };
      if (scenario === 'unverified') return { ok: true, status: 200, json: async () => ({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', email_status: 'guessed', linkedin_url: null } }) };
    }
    throw new Error(`unexpected URL in fake fetch: ${url}`);
  };
}

let passed = 0, failed = 0;
const check = (label, cond) => { if (cond) passed++; else { failed++; console.log(`FAIL: ${label}`); } };

const verified = await lookupContact({ company: 'Acme', apiKey: 'x', fetchImpl: fakeFetch('verified') });
check('verified match returns emailVerified true', verified.contact?.emailVerified === true);

const unverified = await lookupContact({ company: 'Acme', apiKey: 'x', fetchImpl: fakeFetch('unverified') });
check('unverified match returns emailVerified false', unverified.contact?.emailVerified === false);

const noMatch = await lookupContact({ company: 'Acme', apiKey: 'x', fetchImpl: fakeFetch('no_match') });
check('no_match returns contact: null, reason: no_match', noMatch.contact === null && noMatch.reason === 'no_match');

const quota = await lookupContact({ company: 'Acme', apiKey: 'x', fetchImpl: fakeFetch('quota') });
check('quota_exceeded returns contact: null, reason: quota_exceeded', quota.contact === null && quota.reason === 'quota_exceeded');

console.log(`${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
```

Run: `node /home/codespace/.claude/jobs/1610fd23/tmp/verify-apollo-client.mjs`
Expected: `4 passed, 0 failed`. Then delete the file (`rm $CLAUDE_JOB_DIR/tmp/verify-apollo-client.mjs`) — it is a verification aid, not part of the codebase.

- [ ] **Step 4: Add to `server/package.json`'s `check` script**

Append `&& node --check src/modules/contacts/apollo-client.mjs` to the `check` script string (after the last `modules/llm/providers/openai-compatible.mjs` entry).

- [ ] **Step 5: Commit**

```bash
git add server/src/modules/contacts/apollo-client.mjs server/package.json
git commit -m "$(cat <<'EOF'
Add server-side Apollo.io HTTP client (modules/contacts/apollo-client.mjs)

Separate implementation from the CLI's apollo-lookup.mjs (no shared
package, per the design spec), same non-throwing result shape and same
"only 'verified' emails count" rule. Verified with a monkey-patched
fetch across verified/unverified/no-match/quota-exceeded scenarios —
no working Apollo key exists in this environment to test the real
response content against.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: `modules/contacts/repo.mjs` — credential + contact_lookups persistence

**Files:**
- Create: `server/src/modules/contacts/repo.mjs`

**Interfaces:**
- Consumes: `apolloCredentials`, `contactLookups` (Task 1); `encrypt`/`decrypt` (`modules/llm/crypto.mjs`)
- Produces: `export async function getApolloCredentialSummary(userId)` → `{hasApiKey: boolean, updatedAt: Date|null}`
- Produces: `export async function getDecryptedApolloKey(userId)` → `string | null`
- Produces: `export async function upsertApolloCredential(userId, apiKey)` → row
- Produces: `export async function deleteApolloCredential(userId)` → `void`
- Produces: `export async function getContactLookup(userId, applicationId)` → row `| null`
- Produces: `export async function saveContactLookup(userId, applicationId, values)` → row (consumed by Task 5)

- [ ] **Step 1: Write the repo**

```javascript
import { eq, and } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { apolloCredentials, contactLookups } from '../../db/schema.mjs';
import { encrypt, decrypt } from '../llm/crypto.mjs';

/** Never returns the decrypted key — mirrors modules/llm/repo.mjs's listCredentialSummaries. */
export async function getApolloCredentialSummary(userId) {
  const [row] = await db
    .select({ encryptedApiKey: apolloCredentials.encryptedApiKey, updatedAt: apolloCredentials.updatedAt })
    .from(apolloCredentials)
    .where(eq(apolloCredentials.userId, userId))
    .limit(1);
  if (!row) return { hasApiKey: false, updatedAt: null };
  return { hasApiKey: row.encryptedApiKey !== null, updatedAt: row.updatedAt };
}

export async function getDecryptedApolloKey(userId) {
  const [row] = await db.select().from(apolloCredentials).where(eq(apolloCredentials.userId, userId)).limit(1);
  if (!row?.encryptedApiKey) return null;
  return decrypt(row.encryptedApiKey);
}

export async function upsertApolloCredential(userId, apiKey) {
  const encryptedApiKey = encrypt(apiKey);
  const [row] = await db
    .insert(apolloCredentials)
    .values({ userId, encryptedApiKey })
    .onConflictDoUpdate({ target: apolloCredentials.userId, set: { encryptedApiKey, updatedAt: new Date() } })
    .returning();
  return row;
}

export async function deleteApolloCredential(userId) {
  await db.delete(apolloCredentials).where(eq(apolloCredentials.userId, userId));
}

// ── contact_lookups ─────────────────────────────────────────────────────

export async function getContactLookup(userId, applicationId) {
  const [row] = await db
    .select()
    .from(contactLookups)
    .where(and(eq(contactLookups.userId, userId), eq(contactLookups.applicationId, applicationId)))
    .limit(1);
  return row ?? null;
}

/** Upsert-on-applicationId — re-running "Trova contatto" replaces the prior result (same pattern as apply_analyses's upsert-on-jobId, modules/apply-analysis/repo.mjs). */
export async function saveContactLookup(userId, applicationId, values) {
  const [row] = await db
    .insert(contactLookups)
    .values({ userId, applicationId, ...values })
    .onConflictDoUpdate({ target: contactLookups.applicationId, set: { ...values } })
    .returning();
  return row;
}
```

- [ ] **Step 2: `node --check` the new file**

Run: `node --check server/src/modules/contacts/repo.mjs`
Expected: no output, exit 0.

- [ ] **Step 3: Add to `server/package.json`'s `check` script**

Append `&& node --check src/modules/contacts/repo.mjs`.

- [ ] **Step 4: Live verification against real Postgres**

Run (from `server/`, dev server or a one-off `node -e` against the same `db` client): call `upsertApolloCredential('<a real dev user id>', 'test-key-123')`, then `getApolloCredentialSummary(...)` and confirm `hasApiKey: true` and the plaintext never appears in that result, then `getDecryptedApolloKey(...)` and confirm it returns `'test-key-123'` exactly, then `deleteApolloCredential(...)` and confirm a second `getApolloCredentialSummary(...)` call returns `hasApiKey: false`.

- [ ] **Step 5: Commit**

```bash
git add server/src/modules/contacts/repo.mjs server/package.json
git commit -m "$(cat <<'EOF'
Add modules/contacts/repo.mjs: Apollo BYOK credential + contact_lookups CRUD

Reuses modules/llm/crypto.mjs's encrypt/decrypt unchanged.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: `/me/apollo-credential` routes (in `modules/settings`)

**Files:**
- Modify: `server/src/modules/settings/validation.mjs`
- Modify: `server/src/modules/settings/routes.mjs`

**Interfaces:**
- Consumes: `getApolloCredentialSummary`, `upsertApolloCredential`, `deleteApolloCredential` (Task 3)

- [ ] **Step 1: Add the validation schema**

In `server/src/modules/settings/validation.mjs`, after `llmCredentialSchema`:

```javascript
// Apollo BYOK (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
// Single provider, unlike llmCredentialSchema — apiKey is required here (no
// Apollo endpoint that works without one, unlike a local Ollama).
export const apolloCredentialSchema = z.object({
  apiKey: z.string().min(1),
}).strict();
```

- [ ] **Step 2: Add the routes**

In `server/src/modules/settings/routes.mjs`: add to the import from `./validation.mjs`:

```javascript
import { updateSettingsSchema, llmCredentialSchema, apolloCredentialSchema } from './validation.mjs';
```

Add a new import:

```javascript
import { getApolloCredentialSummary, upsertApolloCredential, deleteApolloCredential } from '../contacts/repo.mjs';
```

Add these three routes, after the existing `llm-credentials` routes and before the closing `}` of `settingsRoutes`:

```javascript
  // Apollo BYOK (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md)
  // — single credential, no :provider param (unlike llm-credentials, Apollo
  // is one provider). Same never-echo-the-key shape as listCredentialSummaries.
  app.get('/apollo-credential', async (request) => {
    return getApolloCredentialSummary(request.userId);
  });

  app.put('/apollo-credential', async (request, reply) => {
    const parsed = apolloCredentialSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    await upsertApolloCredential(request.userId, parsed.data.apiKey);
    return getApolloCredentialSummary(request.userId);
  });

  app.delete('/apollo-credential', async (request, reply) => {
    await deleteApolloCredential(request.userId);
    reply.code(204);
  });
```

- [ ] **Step 3: `node --check` both files**

Run: `node --check server/src/modules/settings/validation.mjs && node --check server/src/modules/settings/routes.mjs`
Expected: no output, exit 0.

- [ ] **Step 4: Live verification against the running dev server**

With the dev server running (`npm run dev` in `server/`) and an authenticated session cookie (see `scripts/seed-dev-user.mjs` for the dev user):

```bash
curl -b cookies.txt -X PUT http://localhost:3000/me/apollo-credential -H 'content-type: application/json' -d '{"apiKey":"test-key-123"}'
curl -b cookies.txt http://localhost:3000/me/apollo-credential
curl -b cookies.txt -X DELETE http://localhost:3000/me/apollo-credential -w '%{http_code}'
```

Expected: PUT and GET both return `{"hasApiKey":true,"updatedAt":"..."}` (never the plaintext key), DELETE returns `204`, and a subsequent GET returns `{"hasApiKey":false,"updatedAt":null}`.

- [ ] **Step 5: Commit**

```bash
git add server/src/modules/settings/validation.mjs server/src/modules/settings/routes.mjs
git commit -m "$(cat <<'EOF'
Add GET/PUT/DELETE /me/apollo-credential (Apollo BYOK, single provider)

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: `contact-draft-prompt.mjs` + `find-contact.mjs` — orchestration and LLM drafting

**Files:**
- Create: `server/src/modules/contacts/contact-draft-prompt.mjs`
- Create: `server/src/modules/contacts/find-contact.mjs`

**Interfaces:**
- Consumes: `lookupContact` (Task 2); `getDecryptedApolloKey`, `saveContactLookup` (Task 3); `getApplicationWithJob` (`modules/applications/repo.mjs`); `getEvaluationByUserAndJob` (`modules/evaluate/evaluations-repo.mjs`); `callModel` (`modules/llm/call-model.mjs`); `extractJdSkills`, `classifySkillGaps` (root `jd-skill-gap.mjs`); `checkNoFabrication` (`modules/tailor/guardrail.mjs`)
- Produces: `export function buildContactDraftPrompt({ contact, company, role, jdText, evaluationReportMarkdown })` → `{systemPrompt, userMessage}`
- Produces: `export async function findContactForApplication(userId, applicationId)` → `Promise<{found: boolean, reason?: string, contact?: object, drafts?: {linkedinMessage, emailSubject, emailBody} | null}>` (consumed by Task 6's route)

- [ ] **Step 1: Write `contact-draft-prompt.mjs`**

```javascript
/**
 * Prompt for drafting outreach (LinkedIn message + cold email) from an
 * application's own evaluation report — never from a fresh, unchecked
 * description of the candidate. Mirrors the non-fabrication framing already
 * used in modules/tailor/latex-cv-prompt.mjs.
 */
export function buildContactDraftPrompt({ contact, company, role, jdText, evaluationReportMarkdown }) {
  const systemPrompt = `You write two short outreach drafts from a candidate to a recruiter, using ONLY facts already present in the "Evaluation report" below — never a new claim, metric, or skill not already stated there.

NON-NEGOTIABLE RULE (from this project's AGENTS.md): "Keywords get reformulated, never fabricated." Reorder, reframe, emphasise facts already in the evaluation report — never invent one.

Write:
1. A LinkedIn connection message, MAXIMUM 300 characters, no corporate-speak, no "I'm passionate about...", never mentioning a phone number, ending with a clear call to action.
2. A cold email: a short subject line, and a body of 3-4 sentences using the same Fit → Proof → Call-to-action structure as the LinkedIn message, just less compressed.

Output ONLY this JSON object, no markdown code fence, no commentary:
{"linkedinMessage": "...", "emailSubject": "...", "emailBody": "..."}`;

  const userMessage = `## Recipient
${contact.name} — ${contact.title} at ${company}

## Role being applied to
${role}

## Job description
${jdText}

## Evaluation report (the ONLY source of facts about the candidate)
${evaluationReportMarkdown}

Write the two drafts now.`;

  return { systemPrompt, userMessage };
}
```

- [ ] **Step 2: Write `find-contact.mjs`**

```javascript
import { getApplicationWithJob } from '../applications/repo.mjs';
import { getEvaluationByUserAndJob } from '../evaluate/evaluations-repo.mjs';
import { callModel } from '../llm/call-model.mjs';
import { extractJdSkills, classifySkillGaps } from '../../../../jd-skill-gap.mjs';
import { checkNoFabrication } from '../tailor/guardrail.mjs';
import { getDecryptedApolloKey, saveContactLookup } from './repo.mjs';
import { lookupContact } from './apollo-client.mjs';
import { buildContactDraftPrompt } from './contact-draft-prompt.mjs';

export class ApplicationNotFoundError extends Error {
  constructor() {
    super('application not found');
    this.name = 'ApplicationNotFoundError';
  }
}

/**
 * Orchestrates the whole "Trova contatto" action: Apollo lookup, then (only
 * for a verified email) an LLM drafting pass grounded in this application's
 * own evaluation report, guardrail-checked before being persisted. Never
 * persists a failed lookup — only a row when Apollo actually found someone.
 */
export async function findContactForApplication(userId, applicationId) {
  const row = await getApplicationWithJob(userId, applicationId);
  if (!row) throw new ApplicationNotFoundError();
  const { application, job } = row;

  const apiKey = await getDecryptedApolloKey(userId);
  if (!apiKey) return { found: false, reason: 'no_apollo_key' };

  const { contact, reason } = await lookupContact({ company: job.company, apiKey });
  if (!contact) return { found: false, reason };

  let drafts = null;
  if (contact.emailVerified) {
    const evaluation = await getEvaluationByUserAndJob(userId, job.id);
    if (!evaluation?.reportMarkdown) {
      drafts = null;
    } else {
      const prompt = buildContactDraftPrompt({
        contact, company: job.company, role: job.title,
        jdText: job.descriptionRaw ?? '', evaluationReportMarkdown: evaluation.reportMarkdown,
      });
      const result = await callModel({ userId, systemPrompt: prompt.systemPrompt, userMessage: prompt.userMessage, tier: 'economy' });
      const parsed = JSON.parse(result.text);

      const jdSkills = extractJdSkills(job.descriptionRaw ?? '');
      const gapSkills = classifySkillGaps(jdSkills, evaluation.reportMarkdown).gap;
      const combined = `${parsed.linkedinMessage}\n${parsed.emailSubject}\n${parsed.emailBody}`;
      const guard = checkNoFabrication(combined, gapSkills);
      drafts = guard.ok ? parsed : null;
    }
  }

  const saved = await saveContactLookup(userId, applicationId, {
    name: contact.name,
    title: contact.title,
    email: contact.email,
    emailVerified: contact.emailVerified,
    linkedinUrl: contact.linkedinUrl,
    source: 'apollo',
    draftLinkedinMessage: drafts?.linkedinMessage ?? null,
    draftEmailSubject: drafts?.emailSubject ?? null,
    draftEmailBody: drafts?.emailBody ?? null,
  });

  return { found: true, contact: saved, drafts };
}
```

- [ ] **Step 3: `node --check` both files**

Run: `node --check server/src/modules/contacts/contact-draft-prompt.mjs && node --check server/src/modules/contacts/find-contact.mjs`
Expected: no output, exit 0.

- [ ] **Step 4: Add both to `server/package.json`'s `check` script**

Append `&& node --check src/modules/contacts/contact-draft-prompt.mjs && node --check src/modules/contacts/find-contact.mjs`.

- [ ] **Step 5: Live verification against real Postgres, real dev data, and the real LLM boundary**

Using a real application row for the seeded dev user (one with an evaluation
already recorded) and a real (or deliberately invalid) Apollo key saved via
Task 4's route: call `findContactForApplication(userId, applicationId)`
directly. With an invalid Apollo key, expect `{found: false, reason:
"search_error_401"}` (or whatever Apollo's real API returns) — the same
external-boundary bar as the CLI plan's Task 2. Separately, with
`apollo-client.mjs`'s `lookupContact` monkey-patched to return a fixed
verified contact (same technique as Task 2's fixture script), confirm the
drafting half reaches the real LLM boundary too (the resolved provider's
real `401`/`API_KEY_INVALID`-style error), proving `callModel` is wired
correctly even without a working key to see real draft content.

- [ ] **Step 6: Commit**

```bash
git add server/src/modules/contacts/contact-draft-prompt.mjs server/src/modules/contacts/find-contact.mjs server/package.json
git commit -m "$(cat <<'EOF'
Add find-contact.mjs: Apollo lookup + guardrailed LLM outreach drafting

Drafts are grounded only in the application's own evaluation report,
guardrail-checked with modules/tailor/guardrail.mjs's checkNoFabrication
before being persisted — never fabricated, never generated for an
unverified email or a missing evaluation report.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: `modules/contacts/routes.mjs` + registration

**Files:**
- Create: `server/src/modules/contacts/routes.mjs`
- Modify: `server/src/app.mjs` (import + `app.register`)

**Interfaces:**
- Consumes: `findContactForApplication`, `ApplicationNotFoundError` (Task 5); `getContactLookup` (Task 3)

- [ ] **Step 1: Write the routes**

```javascript
import { requireAuth } from '../auth/require-auth.mjs';
import { getContactLookup } from './repo.mjs';
import { findContactForApplication, ApplicationNotFoundError } from './find-contact.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * GET/POST /contacts/:applicationId — the "Trova contatto" action. Scoped by
 * (userId, applicationId) via getApplicationWithJob inside
 * findContactForApplication/getContactLookup, same ownership pattern as
 * modules/applications/repo.mjs (another user's application 404s exactly
 * like one that doesn't exist).
 */
export default async function contactsRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApplicationNotFoundError) {
      reply.code(404);
      return reply.send({ error: 'application not found' });
    }
    app.log.error({ err }, 'contacts request failed');
    reply.code(500);
    reply.send({ error: 'contact lookup failed' });
  });

  app.get('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    const row = await getContactLookup(request.userId, request.params.applicationId);
    if (!row) {
      reply.code(404);
      return { error: 'no contact found yet for this application — POST to this URL to run a lookup' };
    }
    return row;
  });

  // Re-running replaces the prior result (upsert on applicationId) — same
  // "re-analyze on demand" shape as POST /apply-analysis/:jobId.
  app.post('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return findContactForApplication(request.userId, request.params.applicationId);
  });
}
```

- [ ] **Step 2: Register in `app.mjs`**

Add the import near the other route imports:

```javascript
import contactsRoutes from './modules/contacts/routes.mjs';
```

Add the registration, near `applyAnalysisRoutes` (app.mjs:105):

```javascript
  app.register(contactsRoutes, { prefix: '/contacts' });
```

- [ ] **Step 3: `node --check` and add to `server/package.json`'s `check` script**

Run: `node --check server/src/modules/contacts/routes.mjs && node --check server/src/app.mjs`
Then append `&& node --check src/modules/contacts/routes.mjs` to the `check` script.

- [ ] **Step 4: Live verification against the running dev server**

```bash
curl -b cookies.txt -X POST http://localhost:3000/contacts/<a-real-application-id>
curl -b cookies.txt http://localhost:3000/contacts/<the-same-application-id>
curl -b cookies.txt http://localhost:3000/contacts/<a-uuid-belonging-to-another-user>
```

Expected: POST runs a real lookup (reaching Apollo's real boundary per
Task 5's verification, or `{"found":false,"reason":"no_apollo_key"}` if no
key is saved); GET after a successful POST returns the same persisted row;
GET/POST for another user's application id returns `404`, not another
user's data.

- [ ] **Step 5: Commit**

```bash
git add server/src/modules/contacts/routes.mjs server/src/app.mjs server/package.json
git commit -m "$(cat <<'EOF'
Register GET/POST /contacts/:applicationId (Apollo "Trova contatto")

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 7: Expose the contact on `GET /applications` (LEFT JOIN)

**Files:**
- Modify: `server/src/modules/applications/repo.mjs`

**Interfaces:**
- Consumes: `contactLookups` (Task 1)
- Produces: `getApplicationWithJob`/`listApplicationsWithJobs` now also return a `contact` field, shaped `{name, title, email, emailVerified, linkedinUrl, draftLinkedinMessage, draftEmailSubject, draftEmailBody} | null`

- [ ] **Step 1: Add the projection and LEFT JOIN**

In `server/src/modules/applications/repo.mjs`, add the import and a projection constant, mirroring `applyAnalysisProjection`:

```javascript
import { applications, jobs, applyAnalyses, contactLookups } from '../../db/schema.mjs';

// Mirrors applyAnalysisProjection above — same LEFT JOIN reasoning: most
// applications have no contact lookup yet (it's only triggered by the
// explicit "Trova contatto" button), so this is null, not missing.
const contactProjection = {
  name: contactLookups.name,
  title: contactLookups.title,
  email: contactLookups.email,
  emailVerified: contactLookups.emailVerified,
  linkedinUrl: contactLookups.linkedinUrl,
  draftLinkedinMessage: contactLookups.draftLinkedinMessage,
  draftEmailSubject: contactLookups.draftEmailSubject,
  draftEmailBody: contactLookups.draftEmailBody,
};
```

- [ ] **Step 2: Wire it into `getApplicationWithJob`**

Update the query to add `.leftJoin(contactLookups, eq(contactLookups.applicationId, applications.id))` and add `contact: contactProjection` to the `select`, then collapse an all-null join the same way `applyAnalysis` already is:

```javascript
export async function getApplicationWithJob(userId, id) {
  const [row] = await db
    .select({ application: applications, job: jobs, applyAnalysis: applyAnalysisProjection, contact: contactProjection })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .leftJoin(applyAnalyses, eq(applyAnalyses.jobId, jobs.id))
    .leftJoin(contactLookups, eq(contactLookups.applicationId, applications.id))
    .where(and(eq(applications.id, id), eq(applications.userId, userId)))
    .limit(1);
  if (!row) return null;
  if (row.applyAnalysis && row.applyAnalysis.mode === null) row.applyAnalysis = null;
  if (row.contact && row.contact.name === null) row.contact = null;
  return row;
}
```

- [ ] **Step 3: Wire the same JOIN into `listApplicationsWithJobs`**

Same three changes (import already covers it): add the `leftJoin`, add `contact: contactProjection` to `select`, and collapse the null case in the existing per-row loop:

```javascript
export async function listApplicationsWithJobs(userId, { status } = {}) {
  const conditions = [eq(applications.userId, userId)];
  if (status) conditions.push(eq(applications.status, status));

  const rows = await db
    .select({ application: applications, job: jobs, applyAnalysis: applyAnalysisProjection, contact: contactProjection })
    .from(applications)
    .innerJoin(jobs, eq(applications.jobId, jobs.id))
    .leftJoin(applyAnalyses, eq(applyAnalyses.jobId, jobs.id))
    .leftJoin(contactLookups, eq(contactLookups.applicationId, applications.id))
    .where(and(...conditions))
    .orderBy(desc(applications.updatedAt));

  for (const row of rows) {
    if (row.applyAnalysis && row.applyAnalysis.mode === null) row.applyAnalysis = null;
    if (row.contact && row.contact.name === null) row.contact = null;
  }
  return rows;
}
```

- [ ] **Step 4: `node --check` the file**

Run: `node --check server/src/modules/applications/repo.mjs`
Expected: no output, exit 0.

- [ ] **Step 5: Live verification**

`curl -b cookies.txt http://localhost:3000/applications` before and after
running Task 6's `POST /contacts/:applicationId` for one application —
confirm `contact` is `null` before, and populated (matching the persisted
row) after, while every other application's `contact` stays `null`.

- [ ] **Step 6: Commit**

```bash
git add server/src/modules/applications/repo.mjs
git commit -m "$(cat <<'EOF'
Expose contact_lookups on GET /applications via LEFT JOIN

Same pattern as the existing apply_analyses join — null until the
explicit "Trova contatto" action has run for that application.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 8: Frontend types + API calls

**Files:**
- Modify: `swipe-web/src/lib/types.ts`
- Modify: `swipe-web/src/lib/queries.ts`

**Interfaces:**
- Produces: `ContactLookup` type; `ApplicationEntry.contact: ContactLookup | null`
- Produces: `export function findContact(applicationId: string): Promise<FindContactResult>`
- Produces: `export function fetchApolloCredential(): Promise<ApolloCredentialSummary>`
- Produces: `export function saveApolloCredential(apiKey: string): Promise<ApolloCredentialSummary>`
- Produces: `export function deleteApolloCredential(): Promise<unknown>`

- [ ] **Step 1: Add `ContactLookup` and extend `ApplicationEntry` in `types.ts`**

Immediately after the existing `ApplyAnalysisVerdict`/`ApplicationEntry` block (types.ts:63-74):

```typescript
// Mirrors server/src/modules/applications/repo.mjs's contactProjection.
// null until the explicit "Trova contatto" button has run for this
// application (see server/README.md's modules/contacts section).
export interface ContactLookup {
  name: string;
  title: string | null;
  email: string | null;
  emailVerified: boolean;
  linkedinUrl: string | null;
  draftLinkedinMessage: string | null;
  draftEmailSubject: string | null;
  draftEmailBody: string | null;
}
```

Change `ApplicationEntry` to:

```typescript
export interface ApplicationEntry {
  application: Application;
  job: Job;
  applyAnalysis: ApplyAnalysisVerdict | null;
  contact: ContactLookup | null;
}
```

- [ ] **Step 2: Add the query functions to `queries.ts`**

After the existing `triggerApplyAnalysis` function:

```typescript
// Apollo contact discovery (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
export interface ApolloCredentialSummary {
  hasApiKey: boolean;
  updatedAt: string | null;
}

export interface FindContactResult {
  found: boolean;
  reason?: string;
  contact?: ContactLookup;
  drafts?: { linkedinMessage: string; emailSubject: string; emailBody: string } | null;
}

export function fetchApolloCredential(): Promise<ApolloCredentialSummary> {
  return apiFetch<ApolloCredentialSummary>('/me/apollo-credential');
}

export function saveApolloCredential(apiKey: string): Promise<ApolloCredentialSummary> {
  return apiFetch<ApolloCredentialSummary>('/me/apollo-credential', { method: 'PUT', body: JSON.stringify({ apiKey }) });
}

export function deleteApolloCredential(): Promise<unknown> {
  return apiFetch('/me/apollo-credential', { method: 'DELETE' });
}

export function findContact(applicationId: string): Promise<FindContactResult> {
  return apiFetch<FindContactResult>(`/contacts/${applicationId}`, { method: 'POST' });
}
```

Add `ContactLookup` to the existing `import type { ... } from './types'` block at the top of `queries.ts`.

- [ ] **Step 3: Type-check**

Run: `cd swipe-web && npx tsc -b`
Expected: no errors.

- [ ] **Step 4: Commit**

```bash
git add swipe-web/src/lib/types.ts swipe-web/src/lib/queries.ts
git commit -m "$(cat <<'EOF'
Add ContactLookup type and Apollo credential/find-contact API calls

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 9: Settings — Apollo API key form

**Files:**
- Modify: `swipe-web/src/pages/SettingsPage.tsx`

**Interfaces:**
- Consumes: `fetchApolloCredential`, `saveApolloCredential`, `deleteApolloCredential` (Task 8)

- [ ] **Step 1: Add imports**

Add to the existing import block from `../lib/queries`:

```typescript
fetchApolloCredential, saveApolloCredential, deleteApolloCredential, type ApolloCredentialSummary,
```

- [ ] **Step 2: Add a small `ApolloCredentialForm` component**, placed near `LlmCredentialForm`:

```tsx
function ApolloCredentialForm() {
  const [summary, setSummary] = useState<ApolloCredentialSummary | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchApolloCredential().then(setSummary).catch(() => setSummary({ hasApiKey: false, updatedAt: null }));
  }, []);

  async function handleSave() {
    setSaving(true);
    try {
      const updated = await saveApolloCredential(apiKey);
      setSummary(updated);
      setApiKey('');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    await deleteApolloCredential();
    setSummary({ hasApiKey: false, updatedAt: null });
  }

  return (
    <div className="llm-credential-form">
      <strong>Apollo.io — ricerca contatti</strong>
      <p className="cover-letter-form-hint">
        Opzionale: senza una chiave, il bottone "Trova contatto" non troverà nulla.
        Chiave gratuita (crediti mensili limitati): app.apollo.io → Settings → API.
      </p>
      {summary?.hasApiKey ? (
        <div className="apply-email-copy-row">
          <span>Chiave collegata (aggiornata {summary.updatedAt ? new Date(summary.updatedAt).toLocaleDateString() : ''})</span>
          <button type="button" className="link-btn" onClick={handleDelete}>Rimuovi</button>
        </div>
      ) : (
        <div className="apply-email-copy-row">
          <input
            type="password"
            placeholder="Apollo API key"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
          />
          <button type="button" className="link-btn" disabled={saving || !apiKey} onClick={handleSave}>
            {saving ? 'Salvo…' : 'Salva'}
          </button>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Render it in the Settings page**

Add `<ApolloCredentialForm />` near the existing `<LlmCredentialForm ...>` usage in `SettingsPage.tsx`'s main render.

- [ ] **Step 4: Type-check**

Run: `cd swipe-web && npx tsc -b`
Expected: no errors.

- [ ] **Step 5: Manual verification (Playwright or a real browser)**

Load Settings, confirm the Apollo section renders with no key linked, save a
test key, confirm it flips to "Chiave collegata", click Rimuovi, confirm it
flips back.

- [ ] **Step 6: Commit**

```bash
git add swipe-web/src/pages/SettingsPage.tsx
git commit -m "$(cat <<'EOF'
Add Apollo API key form to Settings (BYOK, single credential)

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 10: Tracker — "Trova contatto" button + `ContactModal`

**Files:**
- Create: `swipe-web/src/components/ContactModal.tsx`
- Modify: `swipe-web/src/pages/TrackerPage.tsx`

**Interfaces:**
- Consumes: `findContact` (Task 8), `ApplicationEntry.contact` (Task 8)

- [ ] **Step 1: Write `ContactModal.tsx`**, mirroring `ApplyEmailModal.tsx`'s copy-to-clipboard shape:

```tsx
import { useState } from 'react';
import type { ContactLookup } from '../lib/types';

interface Props {
  company: string;
  contact: ContactLookup;
  onClose: () => void;
}

/**
 * Result viewer for "Trova contatto" (Apollo). Shows the found contact and,
 * when a verified email produced them, both outreach drafts side by side —
 * never one instead of the other (docs/superpowers/specs/
 * 2026-08-05-apollo-contacto-integration-design.md).
 */
export function ContactModal({ company, contact, onClose }: Props) {
  const [copiedField, setCopiedField] = useState<string | null>(null);

  async function copy(field: string, text: string) {
    await navigator.clipboard.writeText(text);
    setCopiedField(field);
    setTimeout(() => setCopiedField((current) => (current === field ? null : current)), 1500);
  }

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <strong>Contatto — {company}</strong>
          <button className="link-btn" onClick={onClose}>Chiudi</button>
        </div>
        <div className="modal-body">
          <p className="cover-letter-form-hint">
            {contact.name} — {contact.title ?? 'ruolo non specificato'}
            {contact.emailVerified ? ' — email verificata (Apollo)' : ' — nessuna email verificata'}
          </p>
          {contact.draftLinkedinMessage && (
            <label className="cover-letter-field">
              Messaggio LinkedIn
              <div className="apply-email-copy-row">
                <span>{contact.draftLinkedinMessage}</span>
                <button type="button" className="link-btn" onClick={() => copy('linkedin', contact.draftLinkedinMessage!)}>
                  {copiedField === 'linkedin' ? 'Copiato ✓' : 'Copia'}
                </button>
              </div>
            </label>
          )}
          {contact.draftEmailBody && (
            <>
              <label className="cover-letter-field">
                Oggetto email
                <div className="apply-email-copy-row">
                  <span>{contact.draftEmailSubject}</span>
                  <button type="button" className="link-btn" onClick={() => copy('subject', contact.draftEmailSubject!)}>
                    {copiedField === 'subject' ? 'Copiato ✓' : 'Copia'}
                  </button>
                </div>
              </label>
              <label className="cover-letter-field">
                Corpo email (a {contact.email})
                <div className="apply-email-copy-row apply-email-body">
                  <pre>{contact.draftEmailBody}</pre>
                  <button type="button" className="link-btn" onClick={() => copy('body', contact.draftEmailBody!)}>
                    {copiedField === 'body' ? 'Copiato ✓' : 'Copia'}
                  </button>
                </div>
              </label>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Wire the button + modal state into `TrackerPage.tsx`**

Add imports:

```typescript
import { findContact } from '../lib/queries';
import { ContactModal } from '../components/ContactModal';
```

Add state near the existing `tailoring`/`analyzing` state:

```typescript
const [findingContact, setFindingContact] = useState<Set<string>>(new Set());
const [contactModalFor, setContactModalFor] = useState<string | null>(null);
```

Add the handler, alongside `runTailor`:

```typescript
async function runFindContact(applicationId: string) {
  setFindingContact((current) => new Set(current).add(applicationId));
  try {
    await findContact(applicationId);
    // The list refetch that already runs after other tracker actions
    // (see the existing applications reload) picks up the new `contact`
    // field via GET /applications's LEFT JOIN — no separate state needed.
    setContactModalFor(applicationId);
  } finally {
    setFindingContact((current) => { const next = new Set(current); next.delete(applicationId); return next; });
  }
}
```

Add the button in the card render, next to the existing `TailorActions` usage:

```tsx
<button
  type="button"
  className="link-btn"
  disabled={findingContact.has(application.id)}
  onClick={() => runFindContact(application.id)}
>
  {findingContact.has(application.id) ? 'Cerco contatto…' : contact ? 'Aggiorna contatto' : 'Trova contatto'}
</button>
```

Render the modal once, near the other modals at the bottom of the component:

```tsx
{(() => {
  const modalEntry = entries.find((e) => e.application.id === contactModalFor);
  return modalEntry?.contact ? (
    <ContactModal
      company={modalEntry.job.company}
      contact={modalEntry.contact}
      onClose={() => setContactModalFor(null)}
    />
  ) : null;
})()}
```

- [ ] **Step 3: Type-check**

Run: `cd swipe-web && npx tsc -b`
Expected: no errors.

- [ ] **Step 4: Manual browser verification (Playwright)**

With the dev server + a saved Apollo credential (even an invalid one, to
exercise the "no contact found" path if this environment has no internet
access), open the Tracker, click "Trova contatto" on a card, confirm the
button shows a loading state, then either the modal opens (contact found)
or the card simply shows no contact (not found) — no crash either way.

- [ ] **Step 5: Commit**

```bash
git add swipe-web/src/components/ContactModal.tsx swipe-web/src/pages/TrackerPage.tsx
git commit -m "$(cat <<'EOF'
Add "Trova contatto" button + ContactModal to the Tracker

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 11: End-to-end verification + documentation

**Files:**
- Modify: `server/DECISIONS.md` (new `D16` entry)
- Modify: `server/README.md` (modules list + "Cosa manca ancora")
- Modify: `ROADMAP-APP.md` (state audit)

- [ ] **Step 1: Full live run, start to finish**

With Postgres/Redis running and the dev server started: seed/confirm a dev
user with at least one tracked application that has an evaluation report;
save an Apollo credential (real or deliberately invalid); click "Trova
contatto" in the real browser UI; confirm the request reaches Apollo's real
API boundary (Task 5/6's verification); confirm `GET /applications` shows
the `contact` field populated (or not, per whatever Apollo actually
returned) exactly as the UI displays it. Record the actual observed
behavior (which HTTP status Apollo returned, whether outbound internet was
even available in this environment) — do not assume or restate the design
spec's expectations as if they were confirmed results.

- [ ] **Step 2: Write the `server/DECISIONS.md` entry**

Add a new `## D16 — Apollo.io contact discovery (contacto)` section, in the
same style as `D11.1`-`D15`: what was decided (Apollo, not LinkedIn
automation — distinguishing this from D11.1), what was built, and — this is
the part that must be written from Step 1's actual results, not invented —
exactly what was and wasn't verified against a real Apollo/LLM boundary in
this environment, including any real bug found along the way (if any).

- [ ] **Step 3: Update `server/README.md`**

Add `modules/contacts` to its modules list (mirroring how `modules/apply-analysis`
is documented there), and update the "Cosa manca ancora" checklist to reflect
this feature moving from absent to present, noting the same real-vs-mocked
verification boundary as the DECISIONS.md entry.

- [ ] **Step 4: Update `ROADMAP-APP.md`**

Add this feature to the current-state audit, cross-referencing `D16` and the
two plan files under `docs/superpowers/plans/`.

- [ ] **Step 5: Commit**

```bash
git add server/DECISIONS.md server/README.md ROADMAP-APP.md
git commit -m "$(cat <<'EOF'
Document Apollo contact-discovery integration (D16) and update roadmap

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```
