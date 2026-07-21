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
- **Tracker** (`src/pages/TrackerPage.tsx`) — lists `GET /applications` (already
  joined with each job — company/title/url) and lets the status be changed via a
  plain `<select>`, `PATCH`-ing `/applications/:id`. No kanban board yet — a flat
  table is the whole of this pass.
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

## What's not here yet (honest gaps, not silent ones)

- **No feedback loop** (roadmap Fase 4.3 — swipe patterns adjusting ranking weights).
  Every swipe is recorded, nothing reads it back yet beyond `listTopEvaluations`'s
  own already-swiped exclusion.
- **Tracker is a flat table, not the kanban** the roadmap describes for Fase 4.4.
- **No Analytics/Settings screens** (`stats.mjs`/`analyze-patterns.mjs` equivalents,
  digest hour/search-profile editing) — Fase 4 items still open.
- **"Save for later" doesn't resurface** — the roadmap describes a "riproposta dopo N
  giorni con liveness ri-verificata"; today a `save` swipe is recorded identically to
  any other decision and never comes back into the deck. No backend support for that
  resurfacing exists yet either.
- **PWA-specific bits** (installability manifest, offline shell, push notifications)
  aren't wired — this is currently "a Vite React app", not yet "a PWA" in the strict
  sense, despite the stack choice being made with that target in mind.
