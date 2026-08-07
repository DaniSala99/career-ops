# Tracker: tabs instead of kanban columns, actions consolidated into chat

**Date:** 2026-08-07
**Status:** approved, implementing

## Problem

The Tracker (`TrackerPage.tsx`) is a kanban board: 6 forward-funnel columns side by side
(evaluated → applied → responded → interview → offer → hired) plus a collapsed "Chiuse" section
for 3 terminal-negative statuses, drag-and-drop between columns, and each card crowded with
Tailor CV / Tailor Cover letter / Trova contatto / apply-preview / apply-email buttons alongside
a Chat button. The user wants a tabbed layout instead, with the card-level action buttons
consolidated into the chat modal, leaving the card itself lean.

## Scope

### 1. Tabs instead of columns

A tab strip at the top of the Tracker page content (not merged into the app-wide header nav,
which already has 5 items and a documented mobile-wrap fix — adding 7 more there would clutter
it). Seven tabs, same statuses as today, same grouping rationale the current kanban code already
documents for why closed statuses are grouped rather than three more equally-weighted slots:

- Valutate (`evaluated`), Candidate (`applied`), Risposte (`responded`), Colloquio (`interview`),
  Offerta (`offer`), Assunto (`hired`) — one tab each.
- Chiuse — one tab listing all of Rifiutate/Scartate/Skip (`rejected`/`discarded`/`skip`)
  together; each card shows its specific status as a small label since the tab mixes three.

Only one tab's list renders at a time (a `useState<ApplicationStatus | 'closed'>` selector, no
routing needed — same reasoning `App.tsx`'s own top-level nav already documented for skipping a
router).

### 2. Lean cards, no drag-and-drop

Each card in a tab's list: company, title (linked to the job URL), apply-mode badge (🟢/🟡/🔴/📧)
if analyzed, "Analizza candidatura" if not, a **💬 Chat** button, and the existing status
`<select>` (unchanged behavior — picking a new status calls `updateApplicationStatus`, same as
today) to move it between tabs. No `draggable`/`onDrop` — dropped entirely, along with the
re-render-loop bug already fixed once in that code path (mooted, not re-introduced).

Removed from the card entirely (moved into the chat modal, §3): `TailorActions` (Tailor CV /
Tailor Cover letter, PDF download, diff view), the "Trova contatto" button, "Prepara candidatura
(anteprima)", and "Genera bozza email".

### 3. Chat modal grows a "Documenti e contatto" section

`ChatModal.tsx` gains a section above the existing message thread:

- **Tailor CV / Tailor Cover letter** — the exact same `TailorActions` component (button → PDF
  download link → "Vedi differenze"), unchanged internals, just rendered here instead of on the
  card. The existing "Rigenera CV su misura"/"Genera cover letter" chat-action buttons stay
  (D9's chat-layer regenerate path, unchanged) — they already call the same tailor functions;
  no duplication introduced.
- **Trova contatto** — same `findContact` call and result, but shown **inline** in this section
  instead of popping a second modal (`ContactModal`) on top of the chat modal. `ContactModal.tsx`
  itself is retired; its content (email/LinkedIn/drafts display) becomes a small inline component
  reused here.
- **Prepara candidatura (anteprima)** / **Genera bozza email** — shown conditionally on
  `applyAnalysis.mode`, same as today, just relocated. `ApplyPreviewModal`/`ApplyEmailModal` stay
  as their own modals (opened from within the chat modal) — no change to those two components.

### 4. State ownership moves into ChatModal

All the state currently lifted in `TrackerPage` purely to drive card-level buttons — `tailoring`,
`tailorErrors`, `tailorResults`, `diffLoading`, `findingContact`, `contactErrors`, `foundContact`,
`applyPreparing`, `applyErrors`, `generatingEmail`, `emailErrors` — moves into `ChatModal` itself,
scoped to the one `applicationId` it's already opened for. `ChatModal` needs two new props it
doesn't have today: `job` (for the URL/title context the tailor/contact actions need) and
`applyAnalysis`/`contact` (to know which conditional actions to show and pre-fill an existing
contact). `TrackerPage` keeps only what it still needs: `entries`, tab selection, status change,
apply-analysis trigger, and passing the right entry into `ChatModal` when opened.

`DiffModal` stays a `TrackerPage`-level overlay (opened from inside `ChatModal` via a callback
prop, same pattern `onClose` already uses) rather than nested a third level deep — simplest given
it's a full-screen diff view, not really "part of" the chat conversation visually.

## Out of scope

- Any change to the underlying `/applications` API, status values, or apply-analysis/tailor/
  contact backend routes — this is a frontend-only reorganization.
- Search/filter within a tab, or any new sorting — same entries, same order, just grouped by tab
  instead of by column.
