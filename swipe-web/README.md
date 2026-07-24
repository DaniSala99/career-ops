# career-ops swipe-web

Fase 4 of [ROADMAP-APP.md](../ROADMAP-APP.md) (see [ROADMAP-APP-V2.md](../ROADMAP-APP-V2.md) for
the up-to-date state/decisions/open-doubts audit): the Tinder-style discovery UI for the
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
  Drag right/left/up maps to `POST /swipes` with `direction: 'right'|'left'|'up'`;
  a "save for later" button sends `direction: 'save'`. A right/up swipe also gets
  tracked as an application so it immediately shows up in the tracker, per the
  roadmap's Fase 4.2 description of what a "like" gesture should do — but that
  "also track it" logic lives **server-side** now (`swipes/repo.mjs`'s
  `createSwipe`, see `server/README.md`'s `modules/swipes` section and
  `server/DECISIONS.md` D5), not here. This page just calls `POST /swipes` and
  reads the `application` field back if one was created; it used to also call
  `POST /applications` itself, which meant the digest email's one-click
  "interested" link (a different client hitting the same `createSwipe`) never
  created an application — that inconsistency is what moved the logic server-side.
- **Tracker — kanban board** (`src/pages/TrackerPage.tsx`, Fase 4.4) — `GET /applications`
  grouped into columns by status: six forward-funnel columns (evaluated → applied →
  responded → interview → offer → hired) plus a collapsed "Chiuse" section for the
  three terminal-negative statuses (rejected/discarded/skip) — nine equally-weighted
  columns would mostly just be scrolled past. Cards are `draggable`; dropping one on
  a column `PATCH`es `/applications/:id` with that column's status. A per-card
  `<select>` is kept as an accessible/mobile fallback — dragging a native
  `draggable` div between columns on an actual touchscreen is untested (see "not
  here yet" below), so the dropdown always works regardless.
  **A real bug caught building this, not a hypothetical:** the drop-handler factory
  (`handleDrop(status)`, called inline as `onDrop={handleDrop(status)}` during
  render) called `setDragOverColumn(null)` in its own body instead of inside the
  closure it returns — a `setState` call during render, which React re-renders in
  response to, calling the same factory again, looping forever ("Too many
  re-renders", caught by a real Playwright run, not a lint pass). Fixed by moving
  the `setState` inside the returned event handler.
- **Apply-mode badge** (Fase 5, same `TrackerPage.tsx`) — each card shows a 🟢/🟡/🔴
  badge from `applyAnalysis.mode`, joined into `GET /applications` server-side
  (see `server/README.md`'s `modules/applications` section) rather than a
  second per-card fetch. `null` (no analysis yet) shows an "Analizza
  candidatura" link instead, which `POST`s `/apply-analysis/:jobId` on demand
  and re-fetches the list ~5s later (the real Playwright inspection took 3-7s
  while building it — see `server/README.md`'s `modules/apply-analysis`).
  Normally this never needs to be clicked: a right/up swipe already triggers
  the same analysis server-side, fire-and-forget — the manual button exists
  for applications tracked before that wiring existed, or a re-run after an
  ATS changes its form.
- **"Tailor CV" / "Tailor Cover letter"** (Fase 6, rewritten — `server/DECISIONS.md` D8):
  the system never authors a CV or cover letter from scratch. A **"Documenti" section
  in `SettingsPage.tsx`** lets the user upload their own already-written `.tex` CV
  (single file) and cover-letter bundle (`main.tex`+`info.tex`+`body.tex`, three file
  inputs) — validated server-side (`POST /tailor/cv/upload`, `POST
  /tailor/cover-letter/upload`) and stored as the user's canonical documents. From
  the Tracker, each application card has two independent buttons
  (`TailorActions` in `TrackerPage.tsx`) that `POST` `/tailor/:applicationId/cv` or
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
- **Settings** (`src/pages/SettingsPage.tsx`, Fase 4, extended in Fase 6/7) — four sections: user
  preferences (timezone, digest hour, digest on/off, LLM spend tier — `GET`/
  `PATCH /me`, `server/README.md`'s `modules/settings`, which reactively
  re-registers the user's BullMQ scheduler on save); **Documenti** (Fase 6, D8 — upload your own
  canonical `.tex` CV / cover-letter bundle, see above); **Profilo candidatura** (Fase 7, D9 — the
  form-filling data `modules/apply` uses: phone/LinkedIn/GitHub/portfolio/location/work
  authorization/notice period, plus a "risposte standard" list of pattern→answer pairs for
  recurring open questions like "Why {Company}?" — every field here is typed by the user, never
  generated, same rule as the document-tailoring guardrail applied to form answers instead of
  document content); and search-profile management (create/edit/delete, with an add/remove chip
  editor — `src/components/TagListEditor.tsx` — for titles/locations/blacklist/deal-breakers).
  This is also where the feedback banner's "Vai alle Impostazioni" shortcut lands for reasons with
  no auto-applicable action.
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
