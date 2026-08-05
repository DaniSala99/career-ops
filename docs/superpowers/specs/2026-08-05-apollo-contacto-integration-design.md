# Apollo integration for contact discovery (`contacto`)

**Date:** 2026-08-05
**Status:** approved, ready for planning

## Context

`modes/contacto.md` (CLI, single-user) finds hiring manager/recruiter/peer contacts via
WebSearch, then drafts a ≤300-char LinkedIn connection message. It has no way to get a
verified email address, and WebSearch sometimes finds nothing for smaller/less-online
companies.

Apollo.io is a B2B contact-enrichment SaaS with an official API (People Search,
Organization Search, Email Enrichment) — distinct from LinkedIn itself. This is **not**
the LinkedIn/Indeed personal-account automation that `server/DECISIONS.md` D11.1
explicitly closed ("no login/scraping/automation on personal credentials — account ban
risk"). D11.1 stays in force unmodified; Apollo is a separate, ToS-compliant third-party
API, called with a user-supplied Apollo API key, not the user's LinkedIn account.

Goal: let both the CLI (`contacto`) and the multi-user server/`swipe-web` app use Apollo
to (a) raise the hit rate of finding the right contact and (b) get a verified email
address for direct outreach, alongside — never instead of — the existing LinkedIn
message.

## Architecture

Two independent implementations of the same conceptual Apollo calls (People Search +
Email Enrichment), one per surface — no shared package between CLI and server, matching
the repo's existing boundary (CLI `.mjs` scripts in root vs. `server/src/modules/`):

- **CLI**: new `apollo-lookup.mjs`, key read from `.env` (`APOLLO_API_KEY`), invoked by
  `modes/contacto.md`'s "Identify targets" step.
- **Server**: new `server/src/modules/contacts/` module (`apollo-client.mjs`, `repo.mjs`,
  `routes.mjs`), key stored per-user via the same BYOK pattern already built for LLM
  credentials (`modules/llm/crypto.mjs`'s `encrypt`/`decrypt`, AES-256-GCM) — a new
  `apollo_credentials` table mirroring `llm_credentials`.

Neither surface calls the other. Apollo is optional on both: absence of a configured key
(or Apollo finding nothing) is never a hard failure.

## CLI integration

`apollo-lookup.mjs`:
- Input: company name (+ domain if derivable from the report/JD), target role
  (recruiter/hiring manager/peer), optionally a name already found by WebSearch.
- No `APOLLO_API_KEY` → returns `{available: false}` immediately, no network call.
- Calls People Search (org + title) to find a candidate for the role; if found, calls
  Email Enrichment **only for the chosen primary target** (this is the credit-consuming
  call — never run it across every search result).
- Output: `{name, title, email, emailVerified, linkedinUrl, source: "apollo"}` or `null`.

`modes/contacto.md` step 1 ("Identify targets"):
- Try `apollo-lookup.mjs` first (Apollo-first, per the credit-management decision below).
- On no key / no match → silent fallback to today's WebSearch flow. No user-visible
  error; the run just proceeds as it does today.
- Everything downstream (contact-type classification, 3-sentence framework, 300-char
  rule) is unchanged — Apollo only changes *how the contact is found*, not how the
  message is written.

## Server integration

**Schema (new Drizzle migration):**
- `apollo_credentials` (userId FK, encryptedApiKey, createdAt, updatedAt) — mirrors
  `llm_credentials`; reuses `modules/llm/crypto.mjs` verbatim, no new crypto code.
- `contact_lookups` (id, userId FK, applicationId FK, name, title, email,
  emailVerified: bool, linkedinUrl, source: enum `'apollo'|'manual'`, draftMessage,
  draftEmailSubject, draftEmailBody, createdAt) — one row per contact found, attached to
  a tracker application (same 1:N shape as `apply_analyses` → application).

**Routes:**
- `POST /me/apollo-credentials`, `DELETE /me/apollo-credentials` — same shape as the
  existing `/me/llm-credentials`.
- `POST /applications/:id/find-contact` — explicit trigger (not fire-and-forget on
  swipe, to avoid spending Apollo credits on applications the user may discard). Runs
  People Search + Email Enrichment for that application's company/role, persists the
  result + both drafted messages in `contact_lookups`, returns the contact
  (or `{found: false, reason: ...}`).
- `GET /applications` — LEFT JOIN `contact_lookups` so the Tracker response carries the
  contact (if any), same architectural pattern as the existing 🟢/🟡/🔴
  `apply_analyses` badge join.

**UI (`swipe-web/`):** a "Trova contatto" button on the Tracker card, next to "Tailor
CV"/"Tailor Cover letter". No server-side WebSearch fallback exists (WebSearch is an
agent tool, not something the Fastify backend can call) — if Apollo finds nothing, the
card just shows "Nessun contatto trovato", no automatic alternative.

## Output format

When a verified email is available (either surface), always produce **two drafts**,
never one in place of the other:

- **LinkedIn message** (unchanged): ≤300 chars, existing 3-sentence Fit/Proof/CTA
  framework, existing per-persona rules.
- **Email draft**: same style as the existing `email` mode (draft-only, never sent) —
  subject + a longer body (not char-capped), same Fit/Proof/CTA framework expanded to
  3-4 sentences, standard signature block. Same non-fabrication rule as everywhere else
  in career-ops (`voice-dna.md`, never invent a claim).
- If the email is unverified (low Apollo confidence, or Apollo isn't configured) → only
  the LinkedIn message, exactly as today. Never draft an email to an unverified address
  and present it as reliable.
- The final summary names the contact, role, and source ("Apollo — verified email" vs.
  "WebSearch — no verified email"), with both drafts labeled by channel so the user
  picks which (or both) to use.
- Server persists the drafts in `contact_lookups` so the UI can show them without
  re-triggering the Apollo call.

## Error handling

- **No/invalid Apollo key**: never a hard failure. CLI → silent WebSearch fallback.
  Server → `{found: false, reason: "no_apollo_key"}`, UI points to Settings (same place
  BYOK LLM keys are managed today).
- **Apollo quota exhausted** (402/429-style response): same non-fatal treatment —
  CLI falls back, server returns `reason: "quota_exceeded"` (an explicit reason, not a
  generic error, so the user understands it's a plan limit, not a bug).
- **Company not in Apollo's database** (common for small companies/startups):
  `reason: "no_match"` — CLI falls back to WebSearch, server shows "not found" with no
  automatic alternative (per the UI decision above).
- **Match found but email unverified** ("guessed" email Apollo sometimes returns):
  treated identically to "no verified email" — no email draft, LinkedIn message only.
  Never present a low-confidence email as reliable.
- **Rate limiting**: single retry with backoff server-side (same pattern as the
  per-domain throttling already in `modules/scan`). Not needed CLI-side (interactive,
  low frequency).
- **Key removed mid-request**: `find-contact` reads the key fresh from the DB at call
  time, never cached — no race condition to handle beyond that.

## Credit management (Apollo-first, WebSearch fallback)

If a user has configured an Apollo key, Apollo is the primary source; WebSearch (CLI
only) is the fallback when Apollo has no key, no match, or no quota. This is an explicit,
user-triggered action on both surfaces (running `contacto`, or clicking "Trova
contatto") — never an automatic background call that could silently burn credits.

## Testing plan

- **CLI script**: `node --check`; a real run with no key configured (verifies the silent
  WebSearch fallback); a real run with a key (even an invalid one, since no working
  Apollo key exists in this environment) to reach Apollo's real endpoint and observe the
  real error response — same "reached the real external boundary" bar used elsewhere in
  this project (e.g. Anthropic's `401 invalid x-api-key`).
- **Response-dependent logic** (parsing a match, building both drafts): not testable
  against the real boundary without a working key → monkey-patch the HTTP call with
  realistic fixture responses (verified match, unverified match, no match, quota
  exceeded), same approach already used for the CV budget retry-loop tests.
- **Server migration**: a real `drizzle-kit generate` against the schema with
  `apollo_credentials` + `contact_lookups`, confirming only those two tables are new.
- **Server routes**: end-to-end against real Postgres/Redis in this environment — BYOK
  key save/delete round-trip, then `find-contact` with no key (`reason:
  "no_apollo_key"`), then with an invalid key through to Apollo's real boundary.
- **UI**: real Playwright run — "Trova contatto" button, the "no key linked" state
  pointing to Settings, and (via a mocked route response, to avoid spending real Apollo
  credits) both drafts rendering when a contact is found.
- **Known gap to state explicitly, not hide**: no valid Apollo API key exists in this
  environment, so the *content* of a real Apollo response is only verified via mocks,
  never against real Apollo data.

## Explicitly out of scope

- Any LinkedIn/Indeed personal-account login, scraping, or automation — D11.1 stays
  closed; nothing here touches the user's own LinkedIn account.
- A shared CLI/server Apollo package — two small, separate implementations, matching the
  existing repo boundary.
- Automatic (non-user-triggered) contact lookup on swipe/scan — always an explicit
  action, to avoid uncontrolled credit spend.
- A server-side WebSearch-equivalent fallback when Apollo finds nothing (no such tool
  exists in the Fastify backend).
