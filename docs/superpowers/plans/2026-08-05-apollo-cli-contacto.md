# Apollo Contact Discovery — CLI (`contacto`) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `modes/contacto.md` an optional Apollo.io-backed contact lookup (verified email + higher hit rate) that runs before today's WebSearch, falling back to WebSearch silently whenever Apollo has no key, no match, or no quota — and, when a verified email comes back, an additional cold-email draft alongside the existing 300-char LinkedIn message.

**Architecture:** One new root-level script, `apollo-lookup.mjs`, follows this repo's existing CLI-utility convention (`jd-skill-gap.mjs`, `upskill.mjs`): pure, network-free logic functions exported and covered by a `--self-test` flag wired into `test-all.mjs`, plus a thin CLI entrypoint that does the real HTTP calls. `modes/contacto.md` invokes it as a subprocess and reads its JSON stdout, exactly like it uses WebSearch today — the mode's own prose-writing steps (persona classification, 3-sentence framework) are unchanged.

**Tech Stack:** Node.js ≥20 (native `fetch`, no new dependency), `dotenv` (already a soft-dependency in every `*-eval.mjs` script here).

## Global Constraints

- API key: `APOLLO_API_KEY` in `.env`, read the same soft-optional way `gemini-eval.mjs` reads `GEMINI_API_KEY` (see its bootstrap block, lines 1–15) — never crash if `dotenv` itself isn't installed.
- Missing/invalid key or no match is **never** a thrown error — always a structured `{available: false}` or `{available: true, contact: null, reason: ...}` result, since `modes/contacto.md`'s fallback to WebSearch depends on that.
- Never call the Email-Enrichment (credit-consuming) endpoint for more than one candidate per role per run — only the single candidate `pickPrimaryCandidate` selects.
- Never fabricate or upgrade confidence: an Apollo email whose `email_status` isn't `"verified"` is treated identically to "no email found" everywhere downstream.
- Self-test must exercise 100% of the pure parsing/selection logic with zero network calls (`node apollo-lookup.mjs --self-test`, exit 0 on pass, matching `jd-skill-gap.mjs`'s own `runSelfTest` shape).
- Field names below are Apollo's v1 `mixed_people/search` and `people/match` endpoints per public documentation at plan-writing time; Task 2's live-boundary check is what actually confirms them, since no working Apollo key exists in this environment to verify response content against.

---

### Task 1: `apollo-lookup.mjs` — pure logic + self-test

**Files:**
- Create: `apollo-lookup.mjs`

**Interfaces:**
- Produces: `export function buildSearchBody({ company, domain, role })` → `object` (Apollo `mixed_people/search` request body)
- Produces: `export function pickPrimaryCandidate(people, role)` → candidate `object | null`
- Produces: `export function parseEnrichedContact(matchResponse)` → `{name, title, email, emailVerified, linkedinUrl} | null`
- Produces: `export async function lookupContact({ company, domain, role, apiKey, fetchImpl })` → `Promise<{available: boolean, contact?: object|null, reason?: string}>` (used by Task 2's CLI entrypoint and directly by `modes/contacto.md` via the CLI wrapper)
- Produces: `ROLE_TITLE_MAP` (internal constant, not exported — maps `'recruiter'|'hiring_manager'|'peer'` to an array of Apollo `person_titles` search terms)

- [ ] **Step 1: Write `apollo-lookup.mjs`'s pure logic + CLI skeleton**

```javascript
#!/usr/bin/env node
/**
 * apollo-lookup.mjs — Apollo.io contact lookup for modes/contacto.md
 *
 * Usage:
 *   node apollo-lookup.mjs --company "Acme Inc" --role recruiter [--domain acme.com]
 *   node apollo-lookup.mjs --self-test
 *
 * Requires: APOLLO_API_KEY in .env (or environment variable). Absent key,
 * no match, or exhausted quota all print {"available": false} or
 * {"available": true, "contact": null, "reason": "..."} to stdout and exit 0
 * — this script never throws or exits non-zero for a "nothing found" case,
 * since modes/contacto.md's WebSearch fallback depends on a clean JSON read
 * regardless of outcome. A non-zero exit is reserved for a genuinely broken
 * invocation (missing --company/--role) or --self-test failures.
 */

import { fileURLToPath } from 'url';

try {
  const { config } = await import('dotenv');
  config();
} catch {
  // dotenv is optional — fall back to process.env if not installed
}

const APOLLO_SEARCH_URL = 'https://api.apollo.io/v1/mixed_people/search';
const APOLLO_MATCH_URL = 'https://api.apollo.io/v1/people/match';

// Apollo person_titles search terms per contacto persona (modes/contacto.md's
// Recruiter/Hiring Manager/Peer classification). Kept short and broad on
// purpose — Apollo's own relevance ranking narrows results further, and an
// over-specific title list is more likely to return zero candidates than a
// broad one filtered by pickPrimaryCandidate below.
const ROLE_TITLE_MAP = {
  recruiter: ['Recruiter', 'Talent Acquisition', 'People Operations'],
  hiring_manager: ['Engineering Manager', 'Head of Engineering', 'VP Engineering', 'Director of Engineering'],
  peer: ['Software Engineer', 'Engineer'],
};

export function buildSearchBody({ company, domain, role }) {
  const body = {
    person_titles: ROLE_TITLE_MAP[role] ?? ROLE_TITLE_MAP.recruiter,
    organization_name: company,
    page: 1,
    per_page: 5,
  };
  if (domain) body.q_organization_domains = domain;
  return body;
}

/**
 * Apollo's search endpoint ranks by relevance already — this just guards
 * against an empty/malformed `people` array and always returns the first
 * (best-ranked) hit, since lookupContact must enrich at most one candidate.
 */
export function pickPrimaryCandidate(people, role) {
  if (!Array.isArray(people) || people.length === 0) return null;
  return people[0] ?? null;
}

/**
 * `matchResponse.person.email_status` is Apollo's own confidence signal —
 * only 'verified' is ever treated as a real, usable email. Anything else
 * ('guessed', 'unavailable', missing) collapses to emailVerified: false so
 * every downstream consumer (the CLI's own output, modes/contacto.md's
 * email-draft gate) can do one boolean check instead of re-deriving this.
 */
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
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify(body),
  });
  return res;
}

/**
 * Orchestrates search → pick → enrich. Two Apollo calls at most per
 * invocation, and the enrich (credit-consuming) call only ever fires for the
 * single candidate pickPrimaryCandidate returns.
 */
export async function lookupContact({ company, domain, role, apiKey, fetchImpl = fetch }) {
  if (!apiKey) return { available: false };

  let searchRes;
  try {
    searchRes = await callApollo(APOLLO_SEARCH_URL, apiKey, buildSearchBody({ company, domain, role }), fetchImpl);
  } catch {
    return { available: true, contact: null, reason: 'network_error' };
  }
  if (searchRes.status === 402 || searchRes.status === 429) {
    return { available: true, contact: null, reason: 'quota_exceeded' };
  }
  if (!searchRes.ok) {
    return { available: true, contact: null, reason: `search_error_${searchRes.status}` };
  }

  const searchJson = await searchRes.json();
  const candidate = pickPrimaryCandidate(searchJson.people, role);
  if (!candidate) return { available: true, contact: null, reason: 'no_match' };

  let matchRes;
  try {
    matchRes = await callApollo(APOLLO_MATCH_URL, apiKey, { id: candidate.id, reveal_personal_emails: false }, fetchImpl);
  } catch {
    return { available: true, contact: null, reason: 'network_error' };
  }
  if (matchRes.status === 402 || matchRes.status === 429) {
    return { available: true, contact: null, reason: 'quota_exceeded' };
  }
  if (!matchRes.ok) {
    return { available: true, contact: null, reason: `enrich_error_${matchRes.status}` };
  }

  const contact = parseEnrichedContact(await matchRes.json());
  return { available: true, contact };
}

// ── Self-test ──────────────────────────────────────────────────────────────

function runSelfTest() {
  let passed = 0, failed = 0;
  const eq = (label, actual, expected) => {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; } else { failed++; console.log(`  FAIL: ${label}\n    expected: ${e}\n    actual:   ${a}`); }
  };

  eq(
    'buildSearchBody maps recruiter role to recruiter titles',
    buildSearchBody({ company: 'Acme', role: 'recruiter' }).person_titles,
    ROLE_TITLE_MAP.recruiter,
  );
  eq(
    'buildSearchBody omits q_organization_domains when no domain given',
    'q_organization_domains' in buildSearchBody({ company: 'Acme', role: 'recruiter' }),
    false,
  );
  eq(
    'buildSearchBody includes q_organization_domains when a domain is given',
    buildSearchBody({ company: 'Acme', domain: 'acme.com', role: 'recruiter' }).q_organization_domains,
    'acme.com',
  );
  eq('pickPrimaryCandidate returns null for an empty list', pickPrimaryCandidate([], 'recruiter'), null);
  eq('pickPrimaryCandidate returns null for a malformed (non-array) response', pickPrimaryCandidate(undefined, 'recruiter'), null);
  eq(
    'pickPrimaryCandidate returns the first (best-ranked) hit',
    pickPrimaryCandidate([{ id: 'a' }, { id: 'b' }], 'recruiter'),
    { id: 'a' },
  );
  eq(
    'parseEnrichedContact marks a verified email as verified',
    parseEnrichedContact({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', email_status: 'verified', linkedin_url: 'https://linkedin.com/in/jane' } }),
    { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', emailVerified: true, linkedinUrl: 'https://linkedin.com/in/jane' },
  );
  eq(
    'parseEnrichedContact marks a guessed email as NOT verified',
    parseEnrichedContact({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', email_status: 'guessed', linkedin_url: null } }).emailVerified,
    false,
  );
  eq('parseEnrichedContact returns null when there is no person', parseEnrichedContact({}), null);

  console.log(`\napollo-lookup self-test: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

// ── CLI ──────────────────────────────────────────────────────────────────

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
  } else {
    const get = (flag) => { const i = args.indexOf(flag); return i === -1 ? undefined : args[i + 1]; };
    const company = get('--company');
    const role = get('--role');
    if (!company || !role) {
      console.error('Usage: node apollo-lookup.mjs --company "Acme Inc" --role recruiter [--domain acme.com]');
      console.error('       node apollo-lookup.mjs --self-test');
      process.exit(1);
    }
    const result = await lookupContact({
      company,
      domain: get('--domain'),
      role,
      apiKey: process.env.APOLLO_API_KEY,
    });
    console.log(JSON.stringify(result));
  }
}
```

- [ ] **Step 2: Run the self-test**

Run: `node apollo-lookup.mjs --self-test`
Expected: `apollo-lookup self-test: 8 passed, 0 failed`, exit code 0.

- [ ] **Step 3: Verify the no-key fallback path**

Run: `APOLLO_API_KEY= node apollo-lookup.mjs --company "Acme Inc" --role recruiter`
Expected: stdout is exactly `{"available":false}`, exit code 0.

- [ ] **Step 4: Commit**

```bash
git add apollo-lookup.mjs
git commit -m "$(cat <<'EOF'
Add apollo-lookup.mjs: Apollo.io contact search + email enrichment

Pure logic (request building, candidate selection, response parsing) is
self-testable with zero network calls, following jd-skill-gap.mjs's
--self-test convention. Missing key/no match/exhausted quota all return
a structured, non-throwing result so modes/contacto.md's WebSearch
fallback has something clean to check.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: Wire into `test-all.mjs`, `.env.example`, and confirm the real Apollo boundary

**Files:**
- Modify: `test-all.mjs` (`scripts` array, near `jd-skill-gap.mjs --self-test`, test-all.mjs:160)
- Modify: `.env.example` (new section after the OpenAI-compatible block)

**Interfaces:**
- Consumes: `apollo-lookup.mjs`'s CLI entrypoint from Task 1 (no code-level interface — this task only adds a registry entry and docs)

- [ ] **Step 1: Add the self-test entry to `test-all.mjs`**

In the `scripts` array (test-all.mjs, right after the `jd-skill-gap.mjs --self-test` line):

```javascript
  { name: 'apollo-lookup.mjs --self-test', expectExit: 0 },
```

- [ ] **Step 2: Run test-all.mjs to confirm it's picked up**

Run: `node test-all.mjs`
Expected: a new `apollo-lookup.mjs --self-test runs OK` pass line, and `apollo-lookup.mjs syntax OK` from the existing syntax-check loop (any `.mjs` in the repo root is auto-included there — no separate entry needed for that half).

- [ ] **Step 3: Document the API key in `.env.example`**

Add after the "OpenAI-compatible eval" block:

```
# ── Apollo.io contact lookup (apollo-lookup.mjs, used by the `contacto` mode) ─
# Optional — without it, `contacto` falls back to its existing WebSearch flow.
# Free API key (limited monthly credits): https://app.apollo.io → Settings → API
APOLLO_API_KEY=your_apollo_api_key_here
```

- [ ] **Step 4: Confirm the real Apollo HTTP boundary is reachable**

Run (with a placeholder key — this is checking the request reaches Apollo's
server and gets a real auth error, not that the key works):

```bash
APOLLO_API_KEY=invalid-test-key node apollo-lookup.mjs --company "Acme Inc" --role recruiter
```

Expected: `{"available":true,"contact":null,"reason":"search_error_401"}` (or
whatever HTTP status Apollo's real API returns for an invalid key) — confirms
the request is correctly formed and actually reaches `api.apollo.io`, the same
"reached the real external boundary" bar every other module in this project is
held to. **If this environment has no outbound internet access**, state that
explicitly instead of skipping the step silently — this becomes a documented,
not-yet-verified gap (see Task 4).

- [ ] **Step 5: Commit**

```bash
git add test-all.mjs .env.example
git commit -m "$(cat <<'EOF'
Wire apollo-lookup.mjs into test-all.mjs and document APOLLO_API_KEY

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Update `modes/contacto.md` — Apollo-first contact discovery + email draft variant

**Files:**
- Modify: `modes/contacto.md:20-24` (step 1, "Identify targets")
- Modify: `modes/contacto.md` (add a new output section for the email draft, after the existing message-generation step 4)

**Interfaces:**
- Consumes: `apollo-lookup.mjs`'s CLI output shape from Task 1 — `{available: false}` or `{available: true, contact: {name, title, email, emailVerified, linkedinUrl} | null, reason?: string}`

- [ ] **Step 1: Replace step 1 ("Identify targets") with Apollo-first logic**

Replace `modes/contacto.md` lines 20-24:

```markdown
1. **Identify targets**:
   - For each contact type needed (recruiter, hiring manager, 2-3 peers, interviewer if scheduled), first try:
     `node apollo-lookup.mjs --company "{company}" --role {recruiter|hiring_manager|peer} [--domain {domain}]`
   - If the result is `{"available": true, "contact": {...not null...}}` → use `name`/`title` as the
     identified contact, and remember `email`/`emailVerified` for the output step below.
   - If the result is `{"available": false}` or `{"available": true, "contact": null}` (whatever
     the `reason`) → fall back to WebSearch exactly as before, silently — do not mention Apollo,
     quota, or the fallback to the candidate; this is an internal implementation detail, not
     something worth surfacing mid-search.
   - Interviewer contacts (pre-interview, known date) are still found via WebSearch only — Apollo's
     People Search is for finding *a* person at a company by role, not confirming a *specific already
     -known* interviewer's identity.
```

- [ ] **Step 2: Add the email-draft variant after the existing 3-sentence message framework**

Add this new section to `modes/contacto.md`, immediately after the "**Message rules:**" block (end of the LinkedIn power move section, before "## Greeting variant"):

```markdown
### Email draft (only when a verified email was found)

If step 1's Apollo lookup returned `emailVerified: true` for the primary
target, produce a **second, separate draft** — never in place of the LinkedIn
message above, always alongside it:

- **Subject**: short, specific — references the same hook used in the
  LinkedIn message's Sentence 1 (Fit/Hook/Interest depending on persona).
- **Body**: the same Fit/Proof/CTA (or Hook/Proof/CTA, or Interest/Connection/
  CTA) structure as the LinkedIn message, expanded to 3-4 sentences since
  there is no 300-character limit — add one sentence of context an opener
  can't fit, never a new claim not already in `cv.md`/`article-digest.md`.
- **Signature**: candidate's name + one-line role framing, no phone number
  (same rule as the LinkedIn message).
- Label the output clearly: `**Email draft (to {email}, Apollo-verified):**`
  followed by Subject/Body, so the summary never implies this address is
  guessed or unconfirmed.

If `emailVerified` is `false` or no contact was found via Apollo, skip this
section entirely — do not draft an email to an address you don't have, and
do not draft one to an unverified address either.
```

- [ ] **Step 3: Manually verify the mode logic reads correctly end-to-end**

Read `modes/contacto.md` top to bottom once and confirm: (a) step 1 now
references `apollo-lookup.mjs` before WebSearch, (b) the new email-draft
section only triggers on `emailVerified: true`, (c) the Greeting variant
(below the LinkedIn power move section) is untouched — Apollo integration is
scoped to the LinkedIn power move only, per the design spec's "no
LinkedIn-account automation" boundary (D11.1) staying separate from this.

- [ ] **Step 4: Commit**

```bash
git add modes/contacto.md
git commit -m "$(cat <<'EOF'
contacto: try Apollo contact lookup before WebSearch, add email-draft variant

Apollo-first with a silent WebSearch fallback (no key, no match, quota
exhausted all fall back the same way). A verified email now also gets a
drafted cold-email alongside the existing 300-char LinkedIn message —
never in place of it, never for an unverified address.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Documentation — `AGENTS.md` mode table

**Files:**
- Modify: `AGENTS.md` (Skill Modes table, the `contacto` row)

- [ ] **Step 1: Update the `contacto` row's description**

Find the line:
```
| Wants LinkedIn outreach | `contacto` -- identifies hiring manager, recruiter, or team peers via web search; drafts a ≤300-char message tailored to the contact type (recruiter / hiring manager / peer / interviewer) |
```

Replace with:
```
| Wants LinkedIn outreach | `contacto` -- identifies hiring manager, recruiter, or team peers via Apollo.io (verified email, when `APOLLO_API_KEY` is set) with a web-search fallback; drafts a ≤300-char LinkedIn message plus an email draft when a verified address was found, tailored to the contact type (recruiter / hiring manager / peer / interviewer) |
```

- [ ] **Step 2: Commit**

```bash
git add AGENTS.md
git commit -m "$(cat <<'EOF'
docs: update AGENTS.md's contacto mode description for Apollo integration

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```
