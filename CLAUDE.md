@AGENTS.md

<!-- Add Claude Code-specific guidance here only when it has no AGENTS.md counterpart. -->

## Current fork priority: the multi-user "job swipe" service

This fork (DaniSala99/career-ops) is actively building a multi-user backend service on top
of the upstream career-ops CLI tool — see `ROADMAP-APP.md` for the current-state audit and the
next-steps plan updated with everything learned building it, and `server/DECISIONS.md` for the
architectural decisions already made (D1-D5+).

**At the start of every session in this repo**, before doing anything else:

1. Read `server/README.md` — it lists what's already built and tested end-to-end (Fastify
   backend, multi-user Postgres schema, scan + liveness modules wired to real ATS data) and
   what's still missing (see its "Cosa manca ancora" checklist). Also read `swipe-web/README.md`
   for the frontend's own state — it has its own honest-gaps list, separate from the server's.
2. Treat continuing this roadmap as the default task, unless the user explicitly asks for
   something else (e.g. a normal career-ops evaluation/scan/apply run against their own job
   search — that workflow still works as documented in AGENTS.md).
3. Fase 1 (`scan`, `liveness`, `evaluate`, `auth`, `search-profiles`), Fase 2 (`server/src/modules/pipeline/`
   + `server/src/worker.mjs` — the daily BullMQ scheduler), Fase 3+3b (`server/src/modules/mail/`,
   `server/src/modules/swipes/`, `server/src/modules/gmail/` — Resend+MJML digest with signed
   one-click links, a swipe-recording route, and optional per-user Gmail OAuth reply ingestion),
   and Fase 8 (`server/src/modules/applications/` — the tracker API, CRUD + auto-stamped
   `appliedAt`, both digest content and Gmail reply matching now wired to it) are all implemented,
   wired in, and verified end-to-end against real Postgres + Redis in this environment —
   including real calls that reached Anthropic's actual API (`401 invalid x-api-key`), Resend's
   actual API (`validation_error — API key is invalid`), and a real Google OAuth authorize URL
   from `accounts.google.com`, proving the wiring all the way to each external boundary. None of
   the three actual external calls (Anthropic, Resend, a completed Google OAuth consent flow)
   have ever been verified with real credentials — no keys in the build environment, and
   Google's flow needs a human-driven browser redirect that can't happen headlessly anyway.
   Fase 4 (the swipe UI, `swipe-web/` — Vite + React + TypeScript + framer-motion, a sibling
   directory to `server/`, deliberately separate from the upstream `web/` single-user local-first
   UI, see swipe-web/README.md and server/DECISIONS.md D1/D3) is now **complete on the app side**:
   auth, a draggable swipe deck reading `GET /evaluate` (real mouse-drag verified), a tap-to-flip
   score detail view, a kanban tracker (real HTML5 drag-and-drop verified, plus a `<select>`
   fallback for untested touch devices), a feedback-loop banner (Fase 4.3 — surfaces a suggested
   search-profile edit after enough same-reason discards, applies it on click), an Analytics
   screen (funnel + swipe-outcome bar charts), and a Settings screen (digest prefs + search-profile
   editing) — all verified end-to-end with a real Playwright browser against the real API and
   Postgres, which caught and fixed 3 real bugs along the way (an infinite re-render loop in the
   kanban drop handler, an invisible bar-chart fill from an inline-element `width` bug, and a
   feedback suggestion that never retired itself after being applied — see swipe-web/README.md and
   server/README.md's `modules/swipes/insights.mjs` for details). Still open: real touchscreen
   testing (only mouse/Playwright verified), real PWA installability, and "save for later"
   resurfacing. All three backend polish items from the prior next-steps list are also done: a
   Playwright fallback for inconclusive liveness checks (`modules/liveness/browser-fallback.mjs`),
   per-domain (per-ATS-provider) scan throttling (`modules/scan/run-scan.mjs`), and a reactive
   `/me` settings route that re-registers a user's BullMQ scheduler immediately instead of needing
   a manual resync (`modules/settings`). Fase 5 (the auto/assisted/manual apply classifier) has its
   **backend now built and verified** too: `modules/apply-analysis` combines a zero-cost per-vendor
   heuristic with a Playwright form inspection, verified live against 3 real, distinct cases
   (Greenhouse → assisted, Lever → manual with a real hCaptcha challenge confirmed, Workday →
   manual via heuristic alone) — this also caught and fixed 2 real bugs, one in the classifier
   itself (an invisible reCAPTCHA badge was wrongly forcing 'manual') and one in the new shared
   headless-browser singleton (`lib/headless-browser.mjs`) that didn't detect a dead browser
   process and needed an `isConnected()` health check. Not yet done in Fase 5: wiring the
   classifier into the swipe flow, multi-step-form detection, and broader provider coverage (only
   3 of 57 providers tested against real pages so far). **A same-day continuation** (after that
   work was committed/pushed) then wired Fase 5 into the swipe flow — a right/up swipe now
   triggers the classifier automatically (fire-and-forget, `modules/apply-analysis/trigger.mjs`),
   and `GET /applications` exposes the verdict via a LEFT JOIN so `swipe-web/`'s Tracker shows a
   🟢/🟡/🔴 badge with no extra round-trip — and started Fase 6 (document tailoring): `modules/tailor`
   produces a tailored CV in markdown per application, reusing `getCanonicalCv` (`modules/evaluate`)
   and `jd-skill-gap.mjs` unchanged, with an automated post-generation guardrail enforcing AGENTS.md's
   "never fabricate" rule in code (not just a prompt instruction) — verified to the same real
   Anthropic API boundary `modules/evaluate` already reaches. This continuation caught 2 more real
   bugs: a stale server process from before the continuation briefly masked the swipe-trigger test
   (a reminder to check `ps`/`lsof`, not just a restart log, before trusting a fix is live), and the
   frontend's `apiFetch` wrapper always set `content-type: application/json` even on a bodyless POST,
   which Fastify rejects — fixed in the wrapper itself. Not yet done in Fase 6 at that point:
   LaTeX/HTML/PDF rendering of the tailored markdown, cover letters, or a diff-against-canonical
   view. **A later session built a render pipeline for that markdown-based approach, then the user
   overturned the whole premise in the same session**: the system must never author a CV or cover
   letter from scratch, full stop. Everything built on the "tailor a markdown canonical via LLM"
   idea (`run-tailor.mjs`, `run-render.mjs`, `canonical-schema.mjs`, plus an unfinished
   from-scratch cover-letter wizard) was deleted before any of it was ever committed. Fase 6 was
   rebuilt from zero on the opposite premise (D8 in `server/DECISIONS.md`, superseding the deleted
   D6): the user uploads their OWN already-written `.tex` CV (single file) and cover-letter bundle
   (`main.tex`+`info.tex`+`body.tex`), and every application tailors it **in place** — patching
   only the extracted prose slots, never touching preamble or layout — by reusing, unchanged, the
   exact mechanism the CLI already validated for `modes/latex-tex.md`/`modes/cover-letter-tex.md`
   (`lib/latex-content.mjs`, `lib/letter-content.mjs`). Verified the same way as everything else
   here: the LLM-free half (upload, family/manifest detection, the CV's ±5-character patch budget,
   the cover letter's candidate-constant vs. per-application field split, the fabrication
   guardrail, `applyPatches`/`applyLetterPatches`) end-to-end with real `.tex` fixtures, including
   an honest compile failure (no tectonic/pdflatex in this environment); the LLM half via real HTTP
   up to the same Anthropic 401 boundary every module here reaches. `swipe-web/` grew a "Documenti"
   upload section (Settings) and two independent "Tailor CV"/"Tailor Cover letter" buttons per
   Tracker card, plus (same day) a diff-against-canonical view (`GET /cv/canonical`/
   `GET /cover-letter/canonical` + `DiffModal.tsx`, jsdiff's `diffLines`). Still open in Fase 6:
   HTML upload (LaTeX-only for now, a deliberate scope call since the CLI itself never had an HTML
   equivalent to reuse) and an automatic retry when the CV's character budget is exceeded.
   **Fase 7 (one-click apply) started the same day, scope deliberately reduced** (D9): before
   writing any code, the risk was flagged explicitly (this phase touches real third-party
   websites, a qualitatively different risk than document tailoring) and the user chose
   "compile + preview, never submit" — `modules/apply` fills a REAL application form (Playwright,
   only for jobs Fase 5 classified `'auto'`) with only values the user explicitly provided
   (`modules/applicant-profile`, never LLM-written) or already-compiled CV/cover-letter PDFs, then
   screenshots it for review. No submit/confirm route exists anywhere in the module — the user
   always finishes on the real site themselves. Never guesses a select/radio/checkbox value.
   Verified live against a real, current Anthropic posting on Greenhouse (its classification was
   manually forced to `'auto'` for the test, since none of the 3 real cases Fase 5 has classified
   so far are `'auto'`): 28 real fields detected, 6 correctly filled (name/email from the account,
   phone/LinkedIn from the profile, and a stored standing answer correctly matched to the page's
   real "Why Anthropic?" open question), 22 correctly left blank each with a specific reason —
   including every custom dropdown and the page's hidden reCAPTCHA token field, neither ever
   touched. See `ROADMAP-APP.md` for the consolidated, up-to-date state/decisions/open-doubts
   audit and the reordered next-steps plan — check it (and both READMEs) fresh each session rather
   than trusting this note, since those are the one place this can't silently drift.
   **A later session closed two more of Fase 6's remaining gaps.** First, the CV budget-retry gap:
   `tailorCvForApplication` no longer fails outright the first time a proposed CV patch breaks the
   ±5-character budget — it retries just the violating slot(s) with the model (up to twice) and, if
   a slot still can't fit, drops only that slot (keeping the user's original wording) instead of
   failing the whole tailoring, reported transparently via a new `droppedSlots` field. Verified
   end-to-end against real Postgres with the Anthropic SDK's network call monkey-patched (not just
   the usual 401 boundary — this needed the model's actual *response content* under control, across
   three scenarios: retry succeeds within budget, retries exhausted and the slot is dropped, retry
   omits the slot and it's treated as "leave unchanged" — all three passed). `swipe-web/`'s Tracker
   shows a ⚠️ badge with a tooltip when a tailoring result includes dropped slots. Second, in the
   same continuation, PDF CV ingestion's path (a) — "use my PDF as-is" — from the original roadmap's
   Fase 6.3: `uploadCanonicalCvPdf` stores a ready-made PDF as the canonical CV (mutually exclusive
   with the `.tex` upload — most recent wins), and `tailorCvForApplication` detects it and
   short-circuits before the LLM pipeline entirely (`tailored: false`, zero cost, the PDF just
   copied per-application) — `swipe-web/`'s Tracker shows a `📎 PDF usato così com'è` note in place
   of the diff button for that result. This also caught and fixed a latent crash: the cover letter's
   guardrail cross-check called `classifySkillGaps(jdSkills, null)` when the canonical CV was a
   PDF (`content: null`), now guarded the same way "no CV uploaded at all" already was. Verified
   end-to-end against real Postgres, plus live via `curl` against the actual dev server and a real
   browser session for the UI — which caught a real operational issue along the way: the server
   process actually listening on `:3000` had been started without `--watch` in an earlier session,
   so none of this session's edits (including the retry-loop work above) were ever live until it
   was found and restarted — see `server/README.md`'s `modules/tailor` for the full story. Only two
   Fase 6 gaps remain open: HTML upload, and PDF ingestion's path (b) (parsing a PDF into an
   editable canonical document — a different, riskier feature, deliberately not attempted).
   **A later session recovered part of a branch that had diverged and been discarded earlier the
   same day** (`app-ready-session-2026-08-03`, local-only, never pushed — see `server/DECISIONS.md`
   D14 for the full story, surfaced while answering an unrelated question about the last pushed
   commit). That branch had built its own parallel Fase 6/7/multi-LLM work on top of the
   from-scratch generation approach D8 replaced, so most of it stayed discarded — but three pieces
   were rewritten to run on top of D8 instead and merged in: **multi-LLM bring-your-own-key**
   (`modules/llm`, D11.2/D13 — hosted Anthropic stays default; a user can bring their own
   Anthropic/Gemini/OpenAI-compatible key or point at a local Ollama; credentials encrypted at rest
   with AES-256-GCM), **a chat layer per application** (`modules/chat`, D11.3/D12 — an additional
   conversational layer whose "regenerate CV/cover letter" actions now call D8's own tailoring
   functions directly, having lost the original's `extraInstructions` free-text parameter since D8
   has no equivalent hook), and **a fourth Fase 5 verdict, apply-via-email** (D11.4 — a mailto:
   DOM link or JD-text fallback triggers a simplified `modes/email.md`-style draft via
   `modules/tailor/run-apply-email.mjs`). D8's `run-cv-tailor.mjs`/`run-cover-letter-tailor.mjs`
   and `modules/evaluate/run-evaluate.mjs` were migrated from the old single-provider
   `evaluate/llm-client.mjs` (now deleted, along with `anthropic-client.mjs`/`gemini-client.mjs`)
   onto the recovered multi-provider dispatcher as part of this merge — they hadn't needed to,
   before, because BYOK didn't exist on D8's own line yet. **Deliberately not recovered**, because
   they contradicted decisions already in force on this line: that branch's own from-scratch
   document generation (D8 had already replaced it — same reason as the first paragraph of this
   note), a `modules/apply-execute` that clicks a real "Submit application" button on Greenhouse
   behind a second confirmation call (contradicts D9's "no route in this codebase ever clicks a
   real submit button," a stricter stance than that branch's own "V1 scoped, one ATS, full human
   gate"), and a PDF-import-to-markdown path for the canonical CV (would have produced a document
   D8's `.tex`-only tailoring pipeline can't read). Verified after merging: `node --check` on every
   server file, `tsc -b`/`oxlint` clean on `swipe-web/`, a real `drizzle-kit generate` against the
   merged schema (net new: `llm_credentials`, `chat_messages`, the `llm_provider` enum, `'email'`
   added to `apply_mode` — everything else that branch's migrations touched turned out to already
   exist on this line under different names), and a live run against real Postgres/Redis with the
   existing dev user: BYOK save/activate/delete round-tripped correctly, and evaluate/D8's CV
   tailoring/chat send/chat regenerate-cv all correctly reached the real Gemini API boundary
   (`API_KEY_INVALID` on a fake key) through the newly-migrated dispatcher — the same "reached the
   real external boundary" bar every other module in this project is held to. One real bug was
   caught this way and confirmed pre-existing (not introduced by the merge): a stray canonical CV
   row from an earlier verification session had `file_url: null`, which crashed the PDF-as-is
   attach path — a data issue in the shared dev DB, not a code defect; left as encountered after
   confirming it predated this session. Not verified: the recovered BYOK/chat/apply-email
   functionality has no test run against this exact merged code from before the merge — every
   "verified end-to-end" claim for those three attached to the discarded branch's now-superseded
   version of the code, not this one.

**A later session (2026-08-05) added a new feature, Apollo.io-backed contact discovery for the
`contacto` mode**, brainstormed and planned (`docs/superpowers/specs/2026-08-05-apollo-contacto-
integration-design.md`, two independent plans under `docs/superpowers/plans/`) and executed with
`superpowers:subagent-driven-development`. The **CLI plan is complete and pushed**: `apollo-lookup.mjs`
tries Apollo's People Search + Email Enrichment before `contacto`'s existing WebSearch fallback,
never throws, and adds an email-draft variant alongside the existing LinkedIn message only when
Apollo returns a verified address. The **server plan is 6 of 11 tasks in, then stopped mid-plan on
explicit user request** (not blocked, not finished — deliberately paused): schema, HTTP client,
BYOK credential repo/routes, and the `find-contact.mjs` orchestration (guardrail correctly anchored
to the canonical CV, not the evaluation report, after a plan bug was caught in review) are done and
pushed, but **Task 7 (exposing the contact on `GET /applications` via LEFT JOIN) has an open,
diagnosed-but-unfixed bug**: Drizzle uses a nested projection's first key as its internal
LEFT-JOIN-match sentinel, and `contactProjection` lists a nullable field (`name`) first, so a real
Apollo contact with no name currently vanishes entirely instead of showing its (real, verified)
email. Exact fix and full diagnosis were in `ROADMAP-APP.md` §4 item 11 and this plan's own ledger
(since deleted at plan completion, per convention — see the continuation below). Frontend tasks
(8-10) and final docs (Task 11, a `server/DECISIONS.md` D16 entry) hadn't started yet. This session
also surfaced three operational lessons worth not re-learning: a server process started without
`--watch` served stale code and had to be found via `ss -tlnp`/`lsof`, not `ps aux`, three separate
times; a duplicate non-watch `worker.mjs` was found double-consuming the same Redis queue; and
`npm run db:migrate` is broken for a pre-existing, Apollo-unrelated reason (migration `0004`'s
`chat_role` type exists in the DB without being recorded in `drizzle.__drizzle_migrations`) — the
Apollo migration was applied by running its SQL directly via `psql` instead, but the command stays
broken for any future migration until someone reconciles the tracking table with real history.

**The next session resumed this exact plan via `superpowers:subagent-driven-development` and
finished it, Task 7 through the final whole-branch review, in order.** Task 7's diagnosed fix
(reorder `contactProjection` so `emailVerified`, the projection's one NOT NULL field, is the first
key — not `name`) was applied by a fresh implementer, but the controller independently re-verified
it live rather than trusting the report, and caught **the same stale-`--watch` server bug a fourth
time**: the process on :3000 had started 25 minutes *before* the fix's own commit, so the
implementer's "verified live" claim had almost certainly run against pre-fix code. After a proper
restart, the controller confirmed the fix directly against real Postgres itself (bypassing HTTP)
before trusting it. Tasks 8-10 (frontend types/queries, an Apollo API-key form in Settings, a
"Trova contatto" button + `ContactModal` in the Tracker) each shipped literal brief code with real
gaps their own task reviews caught — Settings silently swallowed save/delete errors, and the
Tracker's modal didn't actually open on the click that triggered it (a stale-state bug: `entries`
was never refetched after a successful lookup). Both were plan-mandated (i.e., the plan's own text
specified the buggy code), so per the skill's rule the controller asked the user which should
govern each time, rather than deciding unilaterally — both times the answer was to fix, and both
got a dedicated fix round + scoped re-review. Task 11 ran the first real end-to-end live check
(login, a deliberately-invalid Apollo key saved via the real UI, a real "Trova contatto" click) and
reached Apollo's actual API for a real `search_error_401` rejection — the same "reached the real
external boundary" bar every module in this project is held to — then wrote it all up as D16 in
`server/DECISIONS.md`. **The final whole-branch review (dispatched on the most capable available
model, scoped to this plan's own 18 commits rather than `git merge-base main HEAD` — `app-ready` is
a long-lived branch with ~50 unrelated prior commits from earlier plans, not a fresh feature
branch) found 2 Important bugs neither task-scoped review could have caught, both genuine
integration defects rather than anything plan-mandated, so fixed directly without needing to ask:**
an unguarded LLM call in `find-contact.mjs` that could silently discard an already-found,
credit-consuming Apollo contact on any provider failure (network, quota, an invalid BYOK key), and
`ContactModal.tsx` never rendering the found email or LinkedIn URL unless drafts also existed —
which meant the two paths the plan explicitly designed for (`emailVerified: false`; a verified
email but no evaluation report yet) showed the user nothing actionable at all. Both fixed in one
commit, re-verified live, one scoped re-review confirmed zero new regressions. 15 Minor findings
across the whole plan were deliberately parked rather than fixed — full list in D16 — none judged
load-bearing enough to block the merge. Plan workspace deleted per the skill's own convention once
the final review came back clean; the record now lives in the 20 commits (`c9078b7..d1d6992`) and
in D16.

**A same-day session (2026-08-07) first fixed a recurring app-launch problem, then simplified the
swipe UX on explicit user request.** Launching the app to review it hit a "failed to fetch" the user
said had happened before — diagnosed as this GitHub Codespace's port 3000 (the API) defaulting to
*private* forwarding, so the SPA's background `fetch()` calls hit a GitHub-auth redirect instead of
the API (no CORS headers on that redirect, reported by the browser as a generic network failure).
Fixed for this session (`gh codespace ports visibility 3000:public`) and made durable via a new
`server/scripts/dev-up.mjs` (`npm run dev:up`) that brings up infra + backend + frontend
idempotently and, in a Codespace, re-applies the port-visibility fix and regenerates
`swipe-web/.env.local`'s `VITE_API_URL`/`server/.env`'s `AUTH_TRUSTED_ORIGINS` from the *current*
Codespace name automatically — so a rebuild (new Codespace name) can't silently reintroduce the same
failure. Building it caught its own bug: a first version's "is this process stale?" check produced a
false positive against Node's own `--watch` supervisor (whose child process, the one actually holding
the port, never shows `--watch` in its own command line) — fixed by walking the parent process chain
instead of checking only the port-holding PID.

The user then asked, after seeing the app running, to simplify the swipe deck from four gestures
(right/left/up/save) to two (sì/no), with a right swipe ("mi interessa") now automatically triggering
CV + cover letter tailoring — reversing D9's explicit "always a deliberate, user-initiated action"
stance, recorded as **D17** in `server/DECISIONS.md` rather than silently overwritten. Went through
`superpowers:brainstorming` first (a design doc at
`docs/superpowers/specs/2026-08-07-binary-swipe-auto-tailor-design.md`) since this both changes
existing UX and adds new automatic LLM-cost behavior. New `modules/tailor/auto-trigger.mjs` fires
both tailoring calls fire-and-forget (same contract as `apply-analysis/trigger.mjs`/`chat/seed.mjs`)
from `swipes/repo.mjs`'s `createSwipe`, independently in parallel, posting a confirmation chat
message on success and only logging (never surfacing as a swipe error) on failure — verified live
against real Postgres in two scenarios: a job with too little JD text produced a caught
`InsufficientJdError` for both documents without breaking the swipe (`POST /swipes` still `201` in
~100ms), and a job with a real-length JD reached the actual Anthropic boundary (`401 invalid
x-api-key`) for both, the same "reached the real external boundary" bar every LLM-touching module in
this project is held to. Building this caught the exact stale-process class this project's own
`server/README.md` warns about a fourth-plus time, this time self-inflicted: the running
`node --watch` process didn't reload after the new code (confirmed via `ps -p <pid> -o lstart=`
predating the edits, not by trusting a "success" result), so the first verification pass silently ran
against pre-change code — caught, and fixed by restarting via the new `dev-up.mjs`. On the user's
explicit request, all of the dev user's prior test data was then wiped via a new, reusable
`npm run reset-dev-data` (`server/scripts/reset-dev-data.mjs`) — scoped to evaluations, swipes,
applications, chat messages, documents, and contact lookups for that user, plus the global
`apply_analyses` table (regenerates itself on the next right-swipe) — leaving the account,
search profiles, BYOK credentials, and shared scan data untouched, ready for a clean testing pass.

**A same-day continuation chased a real "failed to fetch" the user hit live testing the app**,
diagnosed as a GitHub Codespaces port-3000 (API) forwarding default to *private*, breaking the
SPA's background `fetch()` calls — fixed for the session and made durable via
`server/scripts/dev-up.mjs` (`npm run dev:up`), which brings up infra + backend + frontend
idempotently and reapplies the Codespace-specific fixes automatically. The user then asked to
simplify the swipe deck from four gestures to two (sì/no), with a right swipe now auto-triggering
CV/cover-letter tailoring — reversing D9, recorded as **D17**. Testing that live surfaced a real,
separate bug: `POST /pipeline/run` ("Cerca ora") had no cap on candidates and checked liveness
sequentially — a broad search filter could match thousands of rows and run for minutes, the actual
cause of the original "failed to fetch". Fixed with a candidate cap plus bounded concurrency for
liveness. That fix then exposed the pipeline's real bottleneck honestly: only ~3% of scanned jobs
had a full job description at all, so almost nothing ever reached evaluate. Built a tiered fetch
(**D18**): free at scan time for Greenhouse/Ashby (verified live, 100% coverage), a cheap per-job
API fetch for Workday (79% of the `jobs` table), and a generic headless-browser fallback for
everything else — verified end-to-end through the exact bug-reproduction path, `prescoreExcluded`
dropping from 128/150 to 11/150. Activating a real BYOK key (first Gemini, then OpenRouter — found
to be a drop-in `openai_compatible` endpoint needing zero code changes) surfaced two more gaps in
the same session: the daily $ budget never trips for a free-tier provider, and no LLM call anywhere
in the codebase had a timeout, so real rate-limit pressure could hang a request indefinitely — both
fixed (an attempt-based cap, a dispatcher-level timeout), traced in part to an orphaned local-Ollama
process (installed and tried per the user's request, but too slow on this environment's 2 CPU cores
for a real evaluate prompt) left consuming 73% of available CPU from an earlier abandoned call.

**The same continuation then redesigned the Tracker** on the user's request: kanban columns with
drag-and-drop became a 7-tab strip (six funnel stages + one grouped "Chiuse" tab), and every
per-application action that used to crowd the card (tailoring, "Trova contatto", apply-preview,
apply-email) moved into the chat modal's new "Documenti e contatto" section — the card itself is
now just company/title/badge/Chat/status. `TailorActions` and the former `ContactModal` (now an
inline `ContactDetails`) became standalone components; the tailoring/contact/apply-prep state that
used to live in `TrackerPage.tsx` moved into `ChatModal.tsx` with the UI, scoped to the one
application a given chat is open for. Verified live: 12 real seeded applications across the new
tabs, chat's new section showing real tailor/contact actions, and a real status change correctly
moving a card between tabs (12→11 / 0→1), zero console errors.

Note: this section lives in `CLAUDE.md` (not `modes/_custom.md`) specifically so it travels with
`git clone`/Codespaces — `modes/_custom.md` is gitignored (local-machine-only by design, see its
own header), which defeats the point of "read this automatically on a fresh clone." The tradeoff:
`CLAUDE.md` is technically a system-layer file per DATA_CONTRACT.md, so a future
`node update-system.mjs apply` could overwrite this section — if that happens, just ask the agent
to re-add it (or re-add it yourself from this history).
