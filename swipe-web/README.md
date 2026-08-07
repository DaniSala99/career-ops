# career-ops swipe-web

Fase 4 of [ROADMAP-APP.md](../ROADMAP-APP.md) (the up-to-date state/decisions/open-doubts audit):
the Tinder-style discovery UI for the
multi-user job-swipe backend in [../server](../server). **Not** the same thing as
[../web](../web) — that's the upstream project's own single-user, local-first,
file-reading UI for the CLI tool. This app talks to `server/`'s HTTP API over the
network and has no local-file access at all; see `server/DECISIONS.md` D1/D3 for why
the two stay separate.

## Stack

Vite + React + TypeScript + framer-motion (drag gestures for the card stack) — no
Next.js, no server-side rendering: this is a client-only SPA that calls the Fastify
API via `fetch`. See `server/DECISIONS.md` D5 for the full rationale (why not `web/`'s
Next.js, why not Expo/React Native yet).

No router (react-router or similar): with only two screens (Swipe, Tracker) behind a
single auth gate, a `useState<'swipe'|'tracker'>` in `App.tsx` is the whole navigation
need — adding a router now would be an abstraction with no second use case yet. Revisit
once Analytics/Settings screens land and deep-linking/back-button behavior starts to
matter (see the open screens below).

## Setup

Requires `server/` running with its Postgres + Redis infra up (see
[../server/README.md](../server/README.md)) and, for local dev, one extra env var
in `server/.env`:

```bash
# server/.env — required so better-auth accepts requests from this app's origin.
# better-auth checks trustedOrigins itself, independent of Fastify's own CORS
# config in app.mjs.
AUTH_TRUSTED_ORIGINS=http://localhost:5173
```

Then:

```bash
npm install
npm run dev       # Vite dev server on http://localhost:5173
```

**Gotcha to test for locally:** the `AUTH_TRUSTED_ORIGINS` value above assumes Vite got
port 5173. If that port is already taken, Vite silently picks the next free one
(5174, 5175, ...) and prints the actual URL it's using — if login fails with no clear
error, check the terminal for the real port and update `AUTH_TRUSTED_ORIGINS` to match.

`VITE_API_URL` (optional, `.env.local`) overrides the API base URL — defaults to
`http://localhost:3000`.

## What's here

- **Auth** (`src/pages/AuthPage.tsx`, `src/lib/auth.ts`) — email+password sign-up/
  sign-in against better-auth's own REST endpoints (`/api/auth/sign-up/email` etc,
  mounted by `server/src/modules/auth/routes.mjs`) rather than pulling in
  better-auth's client SDK for three calls. **Worth revisiting if auth gets more
  complex:** the client SDK may add request signing/CSRF handling this raw-`fetch`
  approach doesn't replicate — fine for email+password today (verified working
  live), but re-evaluate before adding e.g. the Google OAuth linking flow that
  `server/README.md`'s `modules/gmail` section describes, since that flow is
  documented there as "client-driven" via `authClient.linkSocial(...)`, which
  implies the real SDK, not a hand-rolled fetch.
- **Swipe** (`src/pages/SwipePage.tsx`, `src/components/SwipeCard.tsx`) — fetches
  `GET /evaluate` (today's ranking, already excludes swiped jobs — see
  `evaluations-repo.mjs`'s `listTopEvaluations`), renders a draggable card stack.
  **Binary decision only (D17, `server/DECISIONS.md`, supersedes the earlier
  four-way right/left/up/save gesture set):** drag is horizontal-only
  (`drag="x"`), mapping to `POST /swipes` with `direction: 'right'|'left'` —
  two buttons only (✖ Scarta / ❤ Mi interessa), no "super"/"save for later".
  A right swipe ("mi interessa") also gets tracked as an application so it
  immediately shows up in the tracker, per the roadmap's Fase 4.2 description
  of what a "like" gesture should do — but that "also track it" logic lives
  **server-side** now (`swipes/repo.mjs`'s `createSwipe`, see
  `server/README.md`'s `modules/swipes` section and `server/DECISIONS.md`
  D5), not here. This page just calls `POST /swipes` and reads the
  `application` field back if one was created; it used to also call `POST
  /applications` itself, which meant the digest email's one-click
  "interested" link (a different client hitting the same `createSwipe`) never
  created an application — that inconsistency is what moved the logic
  server-side. **Since D17, the same right swipe also fires CV + cover
  letter tailoring automatically** (`modules/tailor/auto-trigger.mjs`,
  fire-and-forget, never blocking the swipe response) — see
  `server/README.md`'s `modules/tailor` section and D17 for the full
  rationale and what it supersedes (D9's "always a deliberate action").
- **Tracker — tabs, not a kanban board** (`src/pages/TrackerPage.tsx`, Fase 4.4, redesigned
  2026-08-07 — see `docs/superpowers/specs/2026-08-07-tracker-tabs-redesign-design.md`) —
  `GET /applications` grouped into a tab strip by status: six forward-funnel tabs
  (evaluated → applied → responded → interview → offer → hired) plus a "Chiuse" tab
  for the three terminal-negative statuses (rejected/discarded/skip), one visible at a
  time via `useState<Tab>`. Originally a kanban board with `draggable` cards dropped
  onto side-by-side columns; the user asked to replace it with tabs and move every
  per-application action (tailoring, "Trova contatto", apply-preview/apply-email) into
  the chat modal instead — see the 💬 Chat bullet below. Cards are now lean: company,
  title, apply-mode badge, a Chat button, and the same status `<select>` as before
  (still the only way to move an entry between tabs — no more drag-and-drop, which also
  retired the kanban-era re-render-loop bug this file used to document here).
- **Apply-mode badge** (Fase 5, same `TrackerPage.tsx`) — each card shows a 🟢/🟡/🔴
  badge from `applyAnalysis.mode`, joined into `GET /applications` server-side
  (see `server/README.md`'s `modules/applications` section) rather than a
  second per-card fetch. `null` (no analysis yet) shows an "Analizza
  candidatura" link instead, which `POST`s `/apply-analysis/:jobId` on demand
  and re-fetches the list ~5s later (the real Playwright inspection took 3-7s
  while building it — see `server/README.md`'s `modules/apply-analysis`).
  Normally this never needs to be clicked: a right swipe already triggers
  the same analysis server-side, fire-and-forget — the manual button exists
  for applications tracked before that wiring existed, or a re-run after an
  ATS changes its form.
- **"Tailor CV" / "Tailor Cover letter"** (Fase 6, rewritten — `server/DECISIONS.md` D8):
  the system never authors a CV or cover letter from scratch. A **"Documenti" section
  in `SettingsPage.tsx`** lets the user upload their own already-written `.tex` CV
  (single file) and cover-letter bundle (`main.tex`+`info.tex`+`body.tex`, three file
  inputs) — validated server-side (`POST /tailor/cv/upload`, `POST
  /tailor/cover-letter/upload`) and stored as the user's canonical documents. From
  the Tracker, each application's chat modal has two independent buttons
  (`TailorActions`, its own component since the 2026-08-07 Tracker redesign moved it
  out of `TrackerPage.tsx` — see `src/components/TailorActions.tsx`) that `POST`
  `/tailor/:applicationId/cv` or
  `/tailor/:applicationId/cover-letter` — these patch the uploaded file **in place**
  (only the extracted prose slots, never preamble/layout, see `server/README.md`'s
  `modules/tailor`), never generate one from nothing. Like the CV/cover-letter
  generation this replaced, this is never triggered automatically — a real LLM cost
  the user opts into per application. Each button tracks its own busy/error/result
  state (keyed `"{applicationId}:{kind}"`) so a failure on one document kind never
  disables the other; on a successful compile the button becomes a download link
  (`downloadTailoredPdf` in `queries.ts` — an authenticated `fetch` + object-URL
  trick, not a bare `<a href>`, since the session cookie lives on the API's origin
  and a cross-origin anchor click can't be trusted to carry it); on a failed compile
  (no LaTeX engine, e.g.) the error shows inline instead of silently doing nothing.
  Uploads use raw `fetch`+`FormData` (`uploadFormData` in `queries.ts`), not
  `apiFetch` — that helper always sets `content-type: application/json`, which would
  break a multipart request (the browser must set its own boundary header).
- **"Oppure: CV già pronto (PDF)"** (Settings, later session — roadmap Fase 6.3's path (a)):
  a second, independent upload control next to the `.tex` CV one, for a user whose CV is
  already a finished PDF with no `.tex` source to tailor. `POST /tailor/cv/upload-pdf`
  stores it as the canonical CV (mutually exclusive with the `.tex` one — whichever was
  uploaded most recently wins, `server/README.md`'s `modules/tailor`). On the Tracker,
  clicking "Tailor CV" against a PDF-as-is canonical CV still works (still attaches a
  per-application copy, still offers a real download link) but returns `tailored: false`
  and no LLM call is made — `TailorActions` renders a `📎 PDF usato così com'è` note (with
  a `title` tooltip explaining why) in place of "📝 Vedi differenze" for that result, since
  there's no text to diff against. `fetchCanonicalCv`'s return type became a
  `CanonicalCvDetail` union (`format: 'latex' | 'pdf_uploaded'`) and `openDiff` narrows on it
  defensively before touching `.content`, even though the diff button is never rendered for
  a `pdf_uploaded` result in normal use.
- **Zip project uploads + cover-letter PDF-as-is** (Settings, later session — closes the last two
  gaps of a plan explicitly deferred, `docs/superpowers/plans/2026-08-04-document-upload-zip-pdf.md`):
  three more upload controls in `DocumentsSection`, alongside the plain-`.tex`/PDF-as-is ones above
  — "Oppure: progetto CV completo (zip)" (a LaTeX project with sibling assets: images, a custom
  `.cls`, fonts — the plain single-`.tex` upload can't carry those), "Oppure: progetto cover letter
  completo (zip)" (the same idea for the 3-file `main.tex`/`info.tex`/`body.tex` bundle), and
  "Oppure: cover letter già pronta (PDF)" (mirroring the CV's own PDF-as-is path). Per **explicit
  user request**, the plain-`.tex`/3-separate-`.tex`-fields upload blocks were **removed from this
  UI** in the same session — only "zip" or "PDF" are offered as canonical-document sources now (the
  backend routes for the plain upload are untouched and still valid for API/script use, see
  `server/README.md`). Each of the now-6 upload targets (CV: plain-removed/PDF/zip; cover letter:
  plain-removed/PDF/zip) clears its siblings' state on a successful upload — **a real bug caught and
  fixed the same session**: the 3 new handlers correctly cleared their siblings, but the pre-existing
  ones didn't clear the 3 new ones, so uploading a CV zip then re-uploading the plain `.tex` left
  both "Caricato ✓" notes showing simultaneously even though the backend only ever treats the most
  recent upload as canonical (most-recent-upload-wins). Fixed by adding the missing
  `setCvZipInfo(null)`/`setLetterZipInfo(null)`/`setLetterPdfInfo(null)` calls to the 3 pre-existing
  handlers — all 6 upload targets now clear both siblings within their group, confirmed by re-tracing
  every handler pair.
  **Verified live differently for the two halves**, per the environment's own constraints: the 3 new
  endpoints were confirmed working end-to-end via real `curl` multipart uploads against the live dev
  server with real fixture files (a real zip archive, a real PDF) — real `family`/`slotCount`/
  `assetCount`/`files` in the responses — plus a Playwright screenshot confirming the new blocks
  render with the right labels/inputs/buttons wired up. A full click-through-the-browser upload
  (selecting a real file via the browser's own file picker) hit an environment-specific snag
  unrelated to this code: this Codespace's `VITE_API_URL` pointed at a public devtunnel domain whose
  session cookie doesn't survive a real Chromium session in this sandbox (only the tunnel's own relay
  cookie does) — confirmed as a tunnel/cookie interaction, not a defect here, by the curl-level
  verification succeeding against the exact same fixtures and endpoints.
- **Cover-letter `tailored`/`reason` passthrough + PDF-as-is diff guard** (`TrackerPage.tsx`, same
  session as the uploads above) — two small, related fixes needed once the cover letter could also
  be a `pdf_uploaded` canonical (mirroring the CV's already-existing handling): (1) `runTailor`'s
  result mapping used to read `tailored`/`reason` off `cvResult` only, which is `null` for a cover
  letter — so a cover letter's own `tailored: false` PDF-as-is result was silently dropped and never
  reached the UI (both fields stayed `undefined`, not `false`, so the "PDF used as-is" branch never
  fired). Fixed by reading both fields off the tailor `result` directly, which both `CvTailorResult`
  and `CoverLetterTailorResult` now declare. (2) `openDiff`'s cover-letter branch gained the same
  `canonical.format === 'pdf_uploaded'` guard the CV branch already had — without it, opening the
  diff view against a PDF-as-is cover letter would read `canonical.infoTex`/`canonical.bodyTex`,
  which don't exist on that union variant (a `tsc` error, and would have been `undefined` at
  runtime); now it shows a clear "no text to compare" message and returns early instead, same
  pattern as the CV. Verified live: with a real PDF uploaded as the canonical cover letter, clicking
  "Tailor Cover letter" now correctly shows the "📎 PDF usato così com'è" hint and a download link
  with no "Vedi differenze" button — confirming fix (1); fix (2)'s guard code was verified by type
  narrowing (`tsc -b` compiles clean) and structural equivalence to the already-proven CV guard,
  since no already-tailored `latex`-format cover letter document existed in this dev DB to drive a
  live diff click-through against (the `.tex` tailoring path itself needs a real LLM call, which
  this environment's placeholder `ANTHROPIC_API_KEY` can't reach — the same ceiling every other
  LLM-touching path here has hit).
- **"📝 Vedi differenze"** (`components/DiffModal.tsx`, same-day continuation) — appears next
  to each tailor result once one exists, opening a before/after view of the canonical document
  the user uploaded vs. what this application's tailoring actually changed. A raw line diff
  (`diffLines` from the `diff`/jsdiff package), not a field-by-field one — re-parsing `.tex`
  structure client-side would duplicate `lib/latex-content.mjs`/`lib/letter-content.mjs`'s logic
  instead of reusing it, and a line diff is already readable for a CV's bullet list or a cover
  letter's `info.tex`/`body.tex`. For the CV, the tailored text is already in memory from the
  tailor response itself (`document.content`); the canonical text is fetched on demand
  (`GET /tailor/cv/canonical`). For the cover letter, both the canonical and the tailored
  `info.tex`/`body.tex` are fetched on demand (`GET /tailor/cover-letter/canonical` for the
  canonical, the existing bundle-file route for the tailored one) since the tailor response
  itself only returns a `fileUrl` pointer, not inline content. Added/removed/unchanged lines get
  distinct background colors (`--like`/`--nope` at low opacity, reusing the swipe deck's own
  color vocabulary rather than inventing a third green/red pair).
- **📧 "Via email" badge + "Genera bozza email"** (Fase 5/6, D7.4 in
  `server/DECISIONS.md`, `TrackerPage.tsx` + `ApplyEmailModal.tsx`) — when
  the apply-analysis verdict for a card is `email` (no online form found,
  only a mailto:/JD-address signal), the badge reads 📧 "Via email" instead
  of 🟢/🟡/🔴, and a "Genera bozza email" button appears. `POST`s
  `/tailor/:applicationId/apply-email` (a simplified port of the CLI's
  `modes/email.md` `hr_application` variant) and opens `ApplyEmailModal` —
  plain text, not markdown, with separate "Copia" buttons for the subject
  and body (the point is pasting into an email client, not downloading a
  PDF). Shows the detected recipient address plainly so the user knows
  where the draft is meant to go.
- **💬 Chat** (`src/components/ChatModal.tsx`, Fase 6 chat layer — D7.3
  confirmed by the user, D9 in `server/DECISIONS.md`) — a "💬 Chat" button
  on each Tracker card opens a per-application conversation. Since the
  2026-08-07 Tracker redesign (`docs/superpowers/specs/
  2026-08-07-tracker-tabs-redesign-design.md`), this modal is also the
  **only** place to reach `TailorActions` (Tailor CV/Tailor Cover letter,
  PDF download, diff view), "Trova contatto" (inline via
  `src/components/ContactDetails.tsx` — the standalone `ContactModal` that
  used to stack a second modal on top of this one is retired), and the
  conditional "Prepara candidatura"/"Genera bozza email" actions, all shown
  in a "Documenti e contatto" section above the message thread — the Tracker
  card itself only has company/title/badge/Chat/status now. Sized to fill
  most of the viewport (`.chat-panel`, `min(1100px, 95vw)` × `90vh`, up from
  the ~560px default modal width) on the user's request, since a real
  conversation plus this new section is cramped in a small centered box.
  All of that
  state (tailoring, contact, apply-prep busy/error) moved from
  `TrackerPage.tsx` into `ChatModal.tsx` itself along with the UI, scoped to
  the one `applicationId` a given chat is already open for; the three
  full-screen overlay results (diff, apply-preview, apply-email) still
  render from `TrackerPage.tsx` — they need to appear above this modal, not
  nested a third level deep — via `onOpenDiff`/`onOpenApplyPreview`/
  `onOpenEmail` callback props.
  Clicking "Rigenera CV su misura"/"Genera cover letter" inside the chat
  calls `POST /chat/:id/regenerate-cv`/`.../regenerate-cover-letter` — the
  exact same D8 in-place LaTeX patching (`run-cv-tailor.mjs`/
  `run-cover-letter-tailor.mjs`) `TailorActions`' own buttons call, no
  separate generation path. Free-form questions
  ("Invia") hit `POST /chat/:id`, rendered as markdown bubbles (user
  messages right-aligned/blue, assistant left-aligned/bordered). The
  conversation is auto-seeded server-side on a right swipe (zero LLM
  cost, reusing the already-computed evaluation report) — this component
  only reads/appends, it never triggers that seed itself. Since D17, the
  same right swipe also fires CV/cover letter tailoring automatically, whose
  confirmation messages land in this same conversation once ready.
- **Score detail (tap-to-flip)** (`SwipeCard.tsx`) — tapping the card (framer-motion's
  own `onTap` gesture, not `onClick` — it coexists with `drag` on the same element
  instead of firing on every drag release) flips it to show the full evaluation
  report, rendered as markdown (`react-markdown` + `remark-gfm`, same combo already
  used by `../web`). Dragging is disabled while flipped (`drag={isTop && !flipped}`)
  — swiping away a card you're mid-read on would be disorienting; tap again to flip
  back first. The `---SCORE_SUMMARY---...---END_SUMMARY---` machine-readable trailer
  (`server/src/modules/evaluate/prompt.mjs` asks the model to append it;
  `parse-summary.mjs` already parsed it server-side into `evaluation.score`/etc,
  shown elsewhere on the card) is stripped before rendering (`src/lib/report.ts`) —
  it's not meant for a human reader. **A real finding, not a hypothetical:** this
  reads `evaluation.reportMarkdown` (the model's full text response), not
  `evaluation.scoreBreakdown` — that column exists in `schema.mjs` ("per-block A-G
  detail") and is accepted by `upsertEvaluation`, but nothing in the current
  pipeline (`run-evaluate.mjs`) ever populates it; it's `null` on every row today.
  Worth flagging back to `server/` — either something should start writing
  structured per-block data into it, or the column should be dropped as dead
  weight, but that's a backend decision, not fixed here.
- **Feedback loop** (`src/components/FeedbackBanner.tsx`, `src/components/ReasonPicker.tsx`,
  Fase 4.3) — every 3rd left-swipe (`SwipePage.tsx`'s `REASON_PROMPT_EVERY`, an
  in-memory counter that resets on reload — deliberately a light touch, not every
  discard) shows a small overlay asking why, with a "Salta" escape hatch always
  available; the reason (`seniority`/`location`/`salary`/`company`/`other`) rides
  along on the same `POST /swipes` call the direction already used
  (`swipes.reason`, a column that already existed — see `server/README.md`'s
  `modules/swipes/insights.mjs`). A banner above the deck polls
  `GET /swipes/insights` after every discard and, only once the server decides one
  reason is both frequent and dominant, offers a single concrete action:
  "Applica" either `PATCH`es the user's first active search profile directly
  (`remotePolicy`/`companyBlacklist` cases) or — for `salary`/`seniority`, where no
  single value is inferrable from a discard count — jumps to the Settings screen
  instead of guessing one. The suggestion logic itself lives server-side
  (`insights.mjs`); this component only renders what it returns.
- **Analytics** (`src/pages/AnalyticsPage.tsx`, Fase 4) — stat tiles (offers
  evaluated, avg score, applications tracked, total swipes) plus two bar charts
  reading `GET /analytics/summary`: a funnel-by-status chart using the dataviz
  skill's validated ordinal blue ramp (one hue, light→dark per stage — evaluated
  is lightest, hired is darkest) and a swipe-outcomes chart reusing the same
  green/red/blue already established for the swipe card's own badges (`--like`/
  `--nope`/`--super`, plus a new `--save` orange) for visual consistency between
  the two screens. Every bar is directly labeled with its category name and count
  (not a legend box) — the skill's accessibility pass allows direct labels in
  place of a legend for ≤4 series, and satisfies it regardless of the bar-fill
  color's own contrast.
  **A real bug caught via a live screenshot, not a hypothetical:** the bar fill
  (`.bar-row-fill`) is a `<span>`, and the CSS `width` property has no effect on a
  non-replaced *inline* element — every bar rendered as an empty gray track with
  no colored fill at all, regardless of its `width: X%` inline style, until
  `display: block` was added.
- **Settings** (`src/pages/SettingsPage.tsx`, Fase 4, extended in Fase 6/7/D7.2) — five sections:
  user preferences (timezone, digest hour, digest on/off, LLM spend tier — `GET`/
  `PATCH /me`, `server/README.md`'s `modules/settings`, which reactively
  re-registers the user's BullMQ scheduler on save); an **LLM section** (D7.2 confirmed by the
  user, D10 in `server/DECISIONS.md` — see below); **Documenti** (Fase 6, D8 — upload your own
  canonical `.tex` CV / cover-letter bundle, see above); **Profilo candidatura** (Fase 7, D9 — the
  form-filling data `modules/apply` uses: phone/LinkedIn/GitHub/portfolio/location/work
  authorization/notice period, plus a "risposte standard" list of pattern→answer pairs for
  recurring open questions like "Why {Company}?" — every field here is typed by the user, never
  generated, same rule as the document-tailoring guardrail applied to form answers instead of
  document content); and search-profile management (create/edit/delete, with an add/remove chip
  editor — `src/components/TagListEditor.tsx` — for titles/locations/blacklist/deal-breakers).
  This is also where the feedback banner's "Vai alle Impostazioni" shortcut lands for reasons with
  no auto-applicable action.
- **LLM section** (`SettingsPage.tsx`'s `LlmSection` + `LlmCredentialForm`) —
  one card for hosted Anthropic (always available, no credential needed) plus
  one card per bring-your-own-key provider (Anthropic/Gemini/OpenAI-compatible,
  the last one also covering a local Ollama via a custom base URL). Saving
  credentials (`PUT /me/llm-credentials/:provider`) and activating a provider
  (`PATCH /me` with `llmProvider`) are separate actions — a saved-but-inactive
  provider shows "Usa questo provider"; the active one shows an "Attivo"
  badge. The API key input is always empty on load (the server never echoes
  it back — only `hasApiKey: boolean`), with a placeholder note when one's
  already saved so leaving it blank doesn't clear it. Every tailoring/evaluate/
  chat call site resolves this per-user choice through `modules/llm/call-model.mjs`
  server-side, so switching providers here changes what every one of those
  features actually calls.
- **"📋 Prepara candidatura (anteprima)"** (`TrackerPage.tsx`, Fase 7, D9) — shown only on a card
  whose `applyAnalysis.mode === 'auto'` (Fase 5's classifier verdict, already in the existing
  `GET /applications` LEFT JOIN, no extra fetch needed). `POST`s `/apply/:applicationId/prepare`,
  which opens the REAL application form with a real Playwright session and fills in only known
  values — then opens `components/ApplyPreviewModal.tsx`: a full-page screenshot of the filled
  form plus a field-by-field table (label → filled value, or the specific reason a field was left
  for manual completion). The modal has **no submit/confirm action anywhere** — a prominent banner
  states plainly that nothing was sent, with a link to the real form for the user to finish and
  submit themselves. The screenshot loads via an authenticated blob fetch
  (`fetchApplyScreenshotUrl` in `queries.ts`), same object-URL pattern as `downloadTailoredPdf`.

**Note on the verification log below:** a local branch diverged from this one for most of a day
(2026-08-03 morning) before being merged back in. Some "Verified" entries below narrate testing
against components that existed only on that branch and were dropped during the merge because they
contradicted D8/D9 (`TailoredCvModal`, `CoverLetterAngleForm`/`CoverLetterModal` — the from-scratch
cover-letter generator — Settings' PDF-import `CvSection`, and `modules/apply-execute`'s real-submit
endpoint). Left in place as an honest historical record rather than rewritten, but don't take a
reference to any of those four as still-current — see "What's here" above for what actually ships.

## Verified

Driven end-to-end with a real Playwright browser against the real `server/` API and
Postgres (not mocked): sign-in → swipe deck renders a real evaluation (score,
company, title, legitimacy tier) → clicking the "mi interessa" **button** records
the swipe and creates a tracked application → switching to the Tracker tab shows it
→ changing its status to `applied` via the dropdown correctly triggers the server's
`appliedAt` auto-stamp (confirmed in the table after reload). No console/page errors
in any step.

**The actual drag gesture is now verified too, and it caught two real bugs** — a
previous pass here only drove the four action buttons, which call the same
`onDecide` handler the drag gesture does but bypass the drag machinery entirely; a
real Playwright mouse-drag test (down → several move steps → up, on `.swipe-card`'s
own bounding box) surfaced two things a button click could never have caught:

1. **Text selection instead of a drag.** The first drag attempt didn't move the
   card at all — the screenshot mid-drag showed the title/company text
   highlighted (native browser text selection) instead of the card translating.
   `.swipe-card` had no `user-select: none`, so a mousedown-and-move starting on
   its own text nodes was captured as a selection gesture before framer-motion's
   pointer handling ever saw it. Fixed in `index.css`.
2. **The draggable card was visually buried behind the non-draggable ones.**
   After fixing (1), the card *still* didn't move — because all three stacked
   `.swipe-card` elements share `position: absolute; inset: 0` with no
   `z-index`, so they paint in DOM order: the two "peeking" cards behind
   (`isTop={false}`, drag disabled), rendered *after* the front card in the
   `.map()`, were stacking visually *on top* of it and swallowing every pointer
   event at that screen position. The front card was draggable in the React
   tree but literally unreachable by a pointer. Fixed by passing an explicit
   `zIndex` prop from `SwipePage.tsx` (`visible.length - i`) into `SwipeCard`'s
   motion `style`.

With both fixed, a real mouse-drag past each threshold correctly recorded the
matching swipe direction end-to-end against real Postgres — `right` and `up` each
created a tracked application (server-centralized, see above), `left` created only
the swipe, and a drag *short of* the threshold correctly snapped back with no swipe
recorded at all. Still not tested: an actual touchscreen (phone/tablet) — the mouse
drag proves the pointer/z-index logic works, but real touch input (multi-touch,
scroll-vs-drag disambiguation) is its own class of gotcha and wasn't exercised here.

**Tap-to-flip, verified against real Postgres data** (a real multi-block markdown
report with a heading, a list, and a GFM table, seeded directly so the render could
be checked against actual content, not a placeholder string): tapping the card
flips it and renders the report — headings, list, and table all present and
legible; the `SCORE_SUMMARY` trailer does not appear in the rendered output;
attempting a full drag gesture while flipped correctly does nothing (card stays,
no swipe recorded — `drag` was off); tapping again flips back to the front, and a
normal button-triggered swipe afterwards still records correctly (no regression
from adding `onTap` alongside `drag` on the same element).

## Verified (kanban, feedback loop, Analytics, Settings — this session)

Driven end-to-end with a real Playwright browser against the real `server/` API
and Postgres, with real seeded data (evaluations, swipes with reasons,
applications at several statuses) rather than placeholders:

- **Kanban** — the funnel columns rendered the right counts and cards for real
  application rows; a real `dragTo()` (native HTML5 drag, not a button click)
  moved a card from "Valutate" to "Colloquio" and the column counts updated
  correctly after the `PATCH`. Caught and fixed the "Too many re-renders" bug
  described above in the process.
- **Feedback loop** — 3 real left-swipes with `reason: 'location'` on real jobs
  produced the expected banner; clicking "Applica" in the real UI `PATCH`ed the
  user's active search profile's `remotePolicy` to `'remote'` (confirmed with a
  direct Postgres query, not just the API response); a second real bug was
  caught here too — the first version of the server-side suggestion logic
  never checked whether its own suggestion had already been applied, so the
  same banner kept reappearing every reload even after "Applica" — fixed by
  having `insights.mjs` check the current active profile before suggesting
  (see `server/README.md`'s `modules/swipes/insights.mjs`).
- **Analytics** — real stat tiles and bar charts rendered against real
  aggregated data; caught and fixed the `<span>`-width bug described above via
  an actual screenshot showing empty gray tracks with no colored fill.
- **Settings** — user-prefs form round-trips through `GET`/`PATCH /me` (a
  toggle produced a real "Salvato ✓" confirmation); search-profile chip editor
  (titles/locations/blacklist/deal-breakers) rendered real data from two
  existing profiles.
- **Header nav** — adding two more nav buttons (Statistiche/Impostazioni)
  exposed a pre-existing layout bug at a 420px mobile viewport: the title
  wrapped letter-by-letter ("career-\nops\nswipe") because the nav, sized to 5
  buttons + logout, squeezed it instead of wrapping to its own line. Fixed with
  `flex-wrap: wrap` on `.app-header` (the title keeps its natural width on line
  1, the nav wraps to line 2 instead of shrinking the title) — a real screenshot
  confirmed the fix, not just the CSS reasoning.

## Verified (apply-analysis badge + tailoring — later same-day continuation)

- **Apply-mode badge** — a real right-swipe on a fresh job triggered the
  server-side analysis (fire-and-forget, confirmed by the swipe itself
  responding in 34ms) and the 🟡 "Assistita" badge appeared on the Tracker
  card ~5s later after the component's own scheduled refetch, without a page
  reload. Also verified the manual "Analizza candidatura" path end-to-end:
  clicking it showed "Analisi in corso…", and after the fix to the
  `apiFetch` empty-body bug (see above), the badge count went from 2 to 3
  after the wait — confirmed via `$$eval` counting `.apply-mode-badge`
  elements before and after, not just visually.
## Verified (Fase 6, rewritten — upload + tailor-in-place, `server/DECISIONS.md` D8)

The earlier "Tailored CV generation"/"Fase 6 render orchestration" verification notes that used
to live here described a from-scratch generation approach that was built, then removed the same
day before ever being committed — the user was explicit that the system must never author a CV
or cover letter from zero. See `server/DECISIONS.md`'s D6 (superseded) and D8 for the full story.

- **The Settings "Documenti" upload section renders correctly** — a real browser session opened
  Impostazioni and confirmed the CV file input, the three cover-letter file inputs
  (main.tex/info.tex/body.tex), and their upload buttons all render with no console errors.
  **Not verified with the automated browser:** actual file *selection* — the browser-automation
  tool available in this environment has no native file-picker support, so the multipart upload
  itself was verified via real `curl` requests against the live server instead (see
  `server/README.md`'s `modules/tailor` section — a real `.tex` upload correctly detected its
  layout family and slot count, a real 3-file bundle upload correctly produced the right manifest).
- **Tracker's "Tailor CV" / "Tailor Cover letter" buttons work independently** — with a real
  canonical CV and cover-letter bundle already uploaded (via `curl`, same reason as above), a real
  browser session opened the Tracker and clicked both buttons on the same card: each reached the
  real backend, which reached the real Anthropic API and got the expected `401 invalid x-api-key`
  (this build environment has no real key) — the UI showed "tailoring failed" under the *specific*
  button that failed, the other button's state was unaffected, confirmed via `get_page_text` and a
  zero-error console check both times.
- **The LLM-free mechanics downstream (slot/manifest extraction, patch application, the CV's
  ±5-character budget check, the cover letter's candidate-constant/per-application field split, the
  fabrication guardrail, and a real compile attempt) were verified separately against real `.tex`
  fixtures**, bypassing the Anthropic boundary this environment can't cross — see `server/README.md`
  for that verification's detail, including the guardrail correctly catching a fabricated skill
  injected on purpose, and both compile attempts failing honestly (no tectonic/pdflatex installed
  here) rather than reporting a fake success.
- **"Vedi differenze" diff view** (`DiffModal.tsx`, same-day continuation) — with a real canonical
  CV and cover-letter bundle uploaded, `window.fetch` monkey-patched for just the tailor POST calls
  (the same trick as above, since a real tailored document needs a live `ANTHROPIC_API_KEY`) to
  return synthetic-but-realistic tailored content, clicking "Vedi differenze" correctly fetched the
  REAL canonical content from the live server (`GET /tailor/cv/canonical` /
  `GET /tailor/cover-letter/canonical`, never mocked) and rendered a line diff against it — verified
  by counting `.diff-added`/`.diff-removed`/`.diff-unchanged` elements in the DOM (2/2/3) against
  the exact changes injected into the fixture, for both the CV (a reworded bullet + an added skill)
  and the cover letter (info.tex's per-application fields + a rewritten body), zero console errors
  in either case.

## Verified (Fase 7 — one-click apply, "prepare + preview only", `server/DECISIONS.md` D9)

- **Real settings data round-trips correctly** — a real `PATCH /me/applicant-profile` (phone,
  LinkedIn, GitHub, location, a "why anthropic" standing answer) followed by opening Impostazioni
  in a real browser session showed every value correctly populated in its input, confirmed by
  reading each input's live `.value` in the DOM, not just the page text.
- **The "📋 Prepara candidatura" button only appears where it should** — only the Tracker card
  whose `applyAnalysis.mode` was `'auto'` showed the button; a card with no analysis yet or a
  different verdict did not, confirmed by reading the rendered card text for both cases.
- **A real click drove a real Playwright session against a live, real, production job posting**
  (`job-boards.greenhouse.io/anthropic/jobs/5101378008` — its classification was manually forced to
  `'auto'` for this test, since none of the 3 real cases already classified by Fase 5 are `'auto'`)
  — the review modal opened with the mandatory "nothing was sent" banner, a link to the real form,
  a full-page screenshot (confirmed as a real, fully-loaded image via `naturalWidth`/`naturalHeight`
  — 1280×5449px, not a broken `<img>`), and a 28-row field table matching the server's real report
  exactly: 6 fields correctly filled (first/last name, email, phone, LinkedIn, and — notably — the
  real "Why Anthropic?" open question matched against the stored "why anthropic" standing answer),
  22 correctly left blank with a specific reason each (every custom dropdown, the hidden reCAPTCHA
  token field, a file-attach field with no compiled PDF yet, and fields recognized as portfolio/work-
  authorization but left blank because those profile fields weren't set) — zero console errors.

## Verified (CV budget-retry badge — later session)

`server/`'s `tailorCvForApplication` no longer fails outright the first time a proposed CV patch
breaks the ±5-character graphics-safety budget — it retries just the violating slot(s) with the
model (up to twice) and, if a slot still can't fit after retrying, drops only that slot (leaving
the original wording) instead of failing the whole tailoring, reporting it via a new
`droppedSlots` field on the tailor response (see `server/README.md`'s `modules/tailor`).
`TrackerPage.tsx`'s `TailorActions` surfaces this: when a "Tailor CV" result includes
`droppedSlots`, a `⚠️ N sezione/i lasciata/e invariata (budget)` note appears next to the PDF/diff
buttons, with a `title` tooltip listing each drop's reason. Verified with a real browser session
(`window.fetch` monkey-patched for just the `POST /tailor/:id/cv` call, same trick already used for
the diff view — a real tailored response needs a live `ANTHROPIC_API_KEY`): the note rendered with
the correct count and the correct tooltip text (read directly from the DOM's `title` attribute, not
just visually), zero console errors, and reloading the page (restoring the real `fetch`) left the
rest of the Tracker working normally. `tsc -b` and `oxlint` both pass clean on the changed files.

## Verified (PDF-as-is canonical CV — later session, roadmap Fase 6.3 path (a))

`server/` gained `POST /tailor/cv/upload-pdf` and a `getCanonicalDocument` that accepts either a
`.tex` or a `pdf_uploaded` canonical CV (most-recent-wins). Driven end-to-end against the real dev
server (`npm run dev`, real Postgres) with real `curl` requests (file-picker interaction still
isn't automatable with the browser tool available here — same known limitation as the `.tex`
upload): a non-PDF upload correctly rejected `422`, a real (magic-byte-valid) PDF accepted and
`GET /tailor/cv/canonical` reflecting `format: "pdf_uploaded"`, `POST /tailor/<id>/cv` against a
real tracked application (Anthropic, from the dev seed) returning `tailored: false` with no LLM
call, and the resulting per-application document downloading as real PDF bytes via the existing
file route. Then a real browser session: Impostazioni shows the new "Oppure: CV già pronto (PDF)"
upload control correctly, and the Tracker's "Tailor CV" on that application renders the real
`⬇️ PDF` download button plus `📎 PDF usato così com'è` in place of `📝 Vedi differenze` (with the
expected `title` tooltip) — zero console errors both times. Test documents created during this
verification (one canonical + two per-application, the second from re-triggering tailoring in the
browser after the first `curl` test) were deleted afterward, restoring the dev user's `.tex` CV as
the canonical one again.

**A real operational bug caught during this verification, not a code bug:** the server process
actually listening on `:3000` had been started with `node src/app.mjs` directly (no `--watch`) in
an earlier session, so none of this session's backend edits — including several commits' worth
before this feature — were ever live. The first `curl` against the new route returned a genuine
Fastify `404 Route not found`, not an application error, because the route plainly didn't exist in
the running process. Confirmed via `Get-NetTCPConnection`/`Get-CimInstance Win32_Process` (which
port-3000 PID was actually listening, and its exact command line), not assumed from the npm script
name — the same "verify with `ps`/`lsof`, don't trust the startup log" lesson a previous session
already learned the hard way (see `server/README.md`), now hit again from a different cause.

## Verified (PDF render + diff view — later continuation)

- **PDF download** — a real browser (real session cookie, real cross-origin
  CORS to `:3000`) fetched `POST /tailor/:applicationId/pdf` directly and got
  back a non-empty `application/pdf` blob; the full UI flow ("Genera CV su
  misura" → modal → "Scarica PDF" → real file download) was verified with
  only the LLM generate call mocked (the render itself needs no API key).
- **Diff view** — against a real tailored document already seeded in
  Postgres (the same Qonto application used for the PDF check) and the real
  placeholder canonical CV, switching to the "Differenze" tab produced 4
  `.diff-added` and 4 `.diff-removed` spans, confirmed via `$$eval` count
  (not just visually), with the removed placeholder text and added tailored
  content both present in the rendered output; switching back to
  "Risultato" still showed the tailored markdown with no regression. A
  screenshot confirmed the green-added/red-strikethrough-removed styling
  reads correctly.

## Verified (cover letter — later continuation)

A real Playwright browser drove the full flow with only the LLM generate
call mocked (`**/tailor/*/cover-letter` POST route, matching the same
approach as the CV tailoring mock above — the render/download steps after
it hit the real backend, since they need no LLM key): clicking "Genera
cover letter" opened `CoverLetterAngleForm` (confirmed via screenshot: all
four fields visible, all optional); filling in one field and a tone,
submitting, opened `CoverLetterModal` with the generated markdown rendered
correctly (headings, bullets); clicking "Scarica PDF" triggered a real
file download (`cover-letter-Qonto.pdf`) against the real
`POST /tailor/:applicationId/cover-letter/pdf` endpoint — confirmed via
Playwright's `download` event, not just a click with no verification.

## Verified (apply-via-email badge + draft — later continuation, D7.4)

With a real job's apply-analysis temporarily set to `mode: 'email'` in
Postgres, a real Playwright browser confirmed the Tracker card showed the
📧 "Via email" badge (`.apply-mode-badge` text content checked directly,
not just visually); clicking "Genera bozza email" (with only the LLM
generate call mocked) opened `ApplyEmailModal` showing the correct
recipient address and subject line; clicking "Copia" on the subject field
was confirmed to actually write to the browser's clipboard
(`navigator.clipboard.readText()` after granting `clipboard-read`/
`clipboard-write` permissions to the Playwright context — without that
grant the browser itself blocks the read, a test-environment detail, not
an app bug) — not just that the button exists and shows a "Copiato ✓" label.

## Verified (CV PDF ingestion — later continuation, D8)

A real Playwright browser drove both upload paths in Settings' new CV
section. "Importa e converti" (with only the LLM extraction call mocked)
correctly showed the review textarea prefilled with the mocked draft
markdown; clicking "Conferma import" added a new markdown row to the CV
list (`.cv-summary-row` count/content checked directly). "Usa così com'è"
was driven against the **real backend, no mock** (the attach path needs no
LLM call at all) — a real PDF file (generated with Playwright) uploaded via
`setInputFiles`, and a working "Scarica" download link appeared on the new
row afterward, confirmed present via `$` (`a[href*="/documents/cv/"]`), not
just visually.

## Verified (chat per-application — later continuation, D7.3/D9)

Against a real seeded chat (a real right-swipe on a job with a real
evaluation triggered the server-side seed, zero LLM cost): a real Playwright
browser opened `ChatModal` via the Tracker's "💬 Chat" button and confirmed
the seeded assistant bubble showed the real score/report content; sending
a free-form question showed the user's bubble appear immediately, and
correctly surfaced an error when the real LLM call hit the same Anthropic
boundary every other module reaches (no key in this build environment) —
proving the user message itself still gets persisted even when the reply
fails (checked directly against the chat history, not assumed). Clicking
"Rigenera CV su misura" (with only that specific LLM call mocked) opened
the **existing, unmodified** `TailoredCvModal` on top of the still-open
chat panel with the regenerated content — direct proof the chat is an
additive layer, not a replacement of the modal/PDF/diff work already built.

## Verified (multi-LLM settings — later continuation, D7.2/D10)

A real Playwright browser drove the full LLM section against the real
backend (no mocking needed — saving/activating/deleting credentials never
calls an external LLM API itself): 4 provider cards rendered, the hosted
Anthropic card showed "Attivo" by default; saving a (fake-value) Gemini key
showed the "già salvata" placeholder hint afterward; clicking "Usa questo
provider" moved the "Attivo" badge to the Gemini card; switching back to
hosted moved it back; clicking "Elimina" removed the saved-key hint. **A
real bug caught live during this same run:** the "Elimina" button produced
a 500 — the same empty-body-with-JSON-content-type bug `apiFetch` had
already been patched for twice (POST/PUT/PATCH), this time on `DELETE`,
which the prior fix's method list didn't cover. Fixed in `lib/api.ts`
again (`DELETE` added to the list) — see server/README.md's `modules/llm`
for the matching server-side root-cause fix a direct curl repro against
`DELETE /search-profiles/:id` showed was needed independent of any client.

## Verified (binary swipe + auto-tailoring on "mi interessa" — D17)

A real Playwright browser drove the simplified swipe deck against the real backend: `.swipe-actions`
rendered exactly 2 buttons (`["Scarta", "Mi interessa"]`), zero `.badge-super` elements in the DOM,
and a real horizontal mouse-drag past the threshold recorded a `right` swipe correctly — `POST
/swipes` responded `201` in ~100ms, confirming the new auto-tailoring trigger doesn't block the
swipe response. The trigger itself (`modules/tailor/auto-trigger.mjs`) was verified in two real
scenarios against Postgres: a job with insufficient JD text produced a caught, logged
`InsufficientJdError` for both CV and cover letter without breaking the swipe; a job with a real-
length JD reached the actual Anthropic API boundary (`401 invalid x-api-key`) for both, same
standard as every other LLM-touching module in this project. See `server/DECISIONS.md` D17 for the
full design and the reasoning for superseding D9.

**A real operational bug caught during this same verification, same class documented several times
elsewhere in this file:** the `node --watch src/app.mjs` process didn't reload after the backend
code changes — `ps -p <pid> -o lstart=` showed the running process started ~15 minutes *before* the
edits, so the first verification pass silently ran against pre-change code (no auto-trigger log
lines at all). Caught by comparing process start time against file mtimes, not by trusting a
"success" result; fixed by killing the stale process and restarting via `scripts/dev-up.mjs`.

## Verified (Tracker tabs redesign — later continuation, 2026-08-07)

A real Playwright browser drove the redesigned Tracker against the real backend and real seeded
data (12 real `evaluated` applications, no fixtures): the tab strip rendered all 7 tabs with
correct counts (`Valutate 12`, the rest `0`); the Valutate tab showed 12 lean cards with real
company/title/badge data; clicking "💬 Chat" on a real card opened `ChatModal` with the new
"Documenti e contatto" section showing "Tailor CV" / "Tailor Cover letter" / "Trova contatto"
above the real seeded conversation content; changing a real card's status `<select>` from
`evaluated` to `applied` correctly moved it — Valutate's count dropped from 12 to 11, Candidate's
rose from 0 to 1, confirmed both via the tab counts and by switching to the Candidate tab and
seeing the card actually there — with zero console errors throughout. The test's own status
change was reverted afterward via a direct Postgres update, so the dev user's seeded data was left
as found.

## What's not here yet (honest gaps, not silent ones)

- **No submit action anywhere in Fase 7, by deliberate choice** (D9) — `ApplyPreviewModal.tsx` has
  no confirm/send button; the user always finishes on the real site themselves.
- **"Prepara candidatura" tested live against only one ATS vendor** (Greenhouse) — Lever/Workday/
  others have no real `mode: 'auto'` case available in this environment to test against yet.
- **No retry or guided correction for a skipped field** — the review table just states why a
  field was left blank; there's no in-app way to fix it before going to the real site.
- **"Save for later" doesn't resurface** — the roadmap describes a "riproposta dopo N
  giorni con liveness ri-verificata"; today a `save` swipe is recorded identically to
  any other decision and never comes back into the deck. No backend support for that
  resurfacing exists yet either.
- **PWA-specific bits** (installability manifest, offline shell, push notifications)
  aren't wired — this is currently "a Vite React app", not yet "a PWA" in the strict
  sense, despite the stack choice being made with that target in mind.
- **Real touchscreen input still untested** — the kanban's native drag-and-drop and
  the swipe deck's drag gesture are both verified via mouse/Playwright
  (`dragTo()`/mouse-move simulation) only; a real phone/tablet's touch handling
  (multi-touch, scroll-vs-drag disambiguation) is its own class of gotcha, per the
  existing note on the swipe deck below.
- **Feedback loop is a single-suggestion-at-a-time signal**, not a ranking-weight
  adjuster — the roadmap's fuller vision (Fase 4.3) describes swipe patterns
  adjusting ranking weights per-user; what's built is the simpler, more literal
  version from the roadmap's own example ("hai scartato 5 offerte on-site: escludo
  on-site?") — a reason→field suggestion the user applies explicitly, not an
  automatic weight adjustment.
- **HTML upload not supported, only LaTeX** — deliberate scope decision (`server/DECISIONS.md`
  D8): the CLI never had a "bring your own template" mode for HTML, only for LaTeX, so
  there's no slot-extraction mechanism to reuse for an arbitrary HTML CV/cover letter yet.
- **File-upload interaction untested with an automated browser** — the browser-automation
  tool available in this environment can't drive a native file picker, so only the visual
  rendering of the upload fields was verified that way; the actual multipart upload was
  verified via real `curl` requests instead (see `server/README.md`).
- **Chat has no real tool-use/agentic loop** (D9) — the model never decides
  on its own to regenerate a document; "Rigenera CV su misura"/"Genera cover
  letter" are explicit buttons the user presses. A deliberate scope choice,
  not a failed attempt at function calling.
- **No touchscreen testing of the chat's own UI** — same untested-on-a-real-
  device gap as the rest of this app's touch interactions.
