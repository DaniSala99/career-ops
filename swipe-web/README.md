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
- **Settings** (`src/pages/SettingsPage.tsx`, Fase 4) — two sections: user
  preferences (timezone, digest hour, digest on/off, LLM spend tier — `GET`/
  `PATCH /me`, `server/README.md`'s `modules/settings`, which reactively
  re-registers the user's BullMQ scheduler on save) and search-profile management
  (create/edit/delete, with an add/remove chip editor —
  `src/components/TagListEditor.tsx` — for titles/locations/blacklist/
  deal-breakers). This is also where the feedback banner's "Vai alle
  Impostazioni" shortcut lands for reasons with no auto-applicable action.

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

## What's not here yet (honest gaps, not silent ones)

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
