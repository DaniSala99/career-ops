# Binary swipe (sì/no) + auto-tailoring on "mi interessa"

**Date:** 2026-08-07
**Status:** approved, implementing

## Problem

`swipe-web`'s swipe deck currently exposes four decisions (destra "mi interessa", sinistra
"scarta", su "super interesse", "salva per dopo") mapped to `swipes.direction` enum values
`right`/`left`/`up`/`save`. The user wants this collapsed to a binary choice — only
"mi interessa" (yes) and "scarta" (no) — and wants a "mi interessa" swipe to automatically kick
off CV + cover letter tailoring (D8's in-place LaTeX patching, `modules/tailor`) and have the
per-application chat (`modules/chat`) reflect the result, with zero extra clicks.

This explicitly reverses `DECISIONS.md` D9's stance ("CV/cover-letter generation... stays a
deliberate action... since that would mean two uncapped premium LLM calls on every single
right-swipe") — recorded here as a new decision (D17) rather than silently overwritten.

## Scope

### 1. Frontend: binary swipe

- `swipe-web/src/components/SwipeCard.tsx` — drag constrained to the horizontal axis
  (`drag="x"`), removing `SWIPE_UP_THRESHOLD`, the `superOpacity`/"SUPER" badge, the `y` motion
  value, and the `up` branch in `handleDragEnd`.
- `swipe-web/src/pages/SwipePage.tsx` — `.swipe-actions` reduced to two buttons (✖ Scarta / ❤ Mi
  interessa); the "⏱ Salva" and "⭐ Super" buttons removed.
- `swipe-web/src/lib/types.ts` — `SwipeDirection` narrowed to `'left' | 'right'`.
- `swipe-web/src/pages/AnalyticsPage.tsx` — `SWIPE_DIRECTIONS`/`SWIPE_LABELS`/`SWIPE_COLORS`
  narrowed to `right`/`left` only (the "Super"/"Salvate" bars go away along with the historical
  data being wiped, see §3).
- The reason-picker feedback loop (every 3rd left-swipe) is untouched — it already only
  operates on `direction === 'left'`.

**Not touched:** the Postgres `swipe_direction` enum keeps `up`/`save` as valid *type* values.
Narrowing a Postgres enum requires recreating the type (no direct `DROP VALUE`), which is
disproportionate here: app-level zod validation (`swipes/routes.mjs`) already refuses to accept
`up`/`save` from a client going forward, and all historical rows using them are being wiped
(§3). No functional value in also touching the DB type.

### 2. Backend: auto-tailoring + chat on "mi interessa"

New file `server/src/modules/tailor/auto-trigger.mjs`:

```js
export function triggerAutoTailoring(userId, applicationId) { ... }
```

Fire-and-forget (same contract as `apply-analysis/trigger.mjs` and `chat/seed.mjs` — never
awaited by the caller). Runs `tailorCvForApplication(userId, applicationId)` and
`tailorCoverLetterForApplication(userId, applicationId)` independently in parallel (one missing
canonical document, e.g. no cover letter uploaded yet, must not block the other). On success,
appends an assistant chat message announcing the result (same text/pattern as
`chat/run-chat.mjs`'s `regenerateCvViaChat`/`regenerateCoverLetterViaChat`). On failure
(including the common "no canonical CV/cover letter uploaded yet" case for a brand-new user's
first swipe), logs and swallows the error — never surfaces as a swipe failure.

Wired into `swipes/repo.mjs`'s `createSwipe`, right after the existing `triggerChatSeed` call,
gated on `direction === 'right'` only (the `|| direction === 'up'` branch is dropped — `up` can
no longer reach this code once §1's validation change ships).

The Tracker's existing manual "Tailor CV"/"Tailor Cover letter" buttons (`TailorActions` in
`TrackerPage.tsx`) are **unchanged** — still useful for a manual re-run after profile edits, or
as a fallback if the auto-trigger ran before canonical documents were uploaded.

**Cost, stated not gated:** every "mi interessa" swipe with canonical documents already uploaded
now always costs 2 premium LLM calls, uncapped. No budget guard is added (the existing
`pipeline/budget.mjs` cap only covers `evaluate`) — out of scope unless requested later.

### 3. Dev data reset

New reusable script `server/scripts/reset-dev-data.mjs`, run once after implementation is
verified. Truncates, scoped to the dev user (or globally where a table has no `userId`, safe in
this single-dev-user local environment): `evaluations`, `swipes`, `applications`,
`chat_messages`, `documents`, `contact_lookups`, and the global `apply_analyses` table
(regenerates itself on the next right-swipe regardless). Leaves untouched: `users`,
`search_profiles`, `llm_credentials`/`apollo_credentials`, `applicant_profiles`, `jobs`.

### 4. Docs

- `swipe-web/README.md` / `server/README.md` — describe the binary swipe model and the
  auto-tailoring trigger where the old four-way swipe and D9's manual-only tailoring are
  currently documented.
- `server/DECISIONS.md` — new **D17**: binary swipe, auto-tailor-on-like, supersedes D9's
  "always manual" stance.

## Out of scope

- Any change to the digest email's one-click links (already only has "❤️ Mi interessa" — no
  super/save link existed there).
- A spend cap on the new auto-tailoring trigger.
- Migrating the Postgres `swipe_direction` enum type.
