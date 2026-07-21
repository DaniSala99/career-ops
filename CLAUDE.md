@AGENTS.md

<!-- Add Claude Code-specific guidance here only when it has no AGENTS.md counterpart. -->

## Current fork priority: the multi-user "job swipe" service

This fork (DaniSala99/career-ops) is actively building a multi-user backend service on top
of the upstream career-ops CLI tool — see `@ROADMAP-APP.md` for the original full plan (imported
below), `ROADMAP-APP-V2.md` for the current-state audit and the next-steps plan updated with
everything learned building it, and `server/DECISIONS.md` for the architectural decisions already
made (D1-D5+).

@ROADMAP-APP.md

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
   A first slice of Fase 4 (the swipe UI) now exists too, in `swipe-web/` (Vite + React +
   TypeScript + framer-motion — a new sibling directory to `server/`, deliberately separate from
   the upstream `web/` single-user local-first UI, see swipe-web/README.md and server/DECISIONS.md
   D1/D3): auth, a draggable swipe deck reading `GET /evaluate` (real mouse-drag verified, not
   just button clicks — this caught and fixed two real bugs, a missing `user-select: none` and a
   missing `z-index` that made the draggable card visually unreachable), a tap-to-flip score
   detail view rendering the full report as markdown, and a flat tracker table — all verified
   end-to-end with a real Playwright browser against the real API and Postgres. Still open in
   swipe-web/: the feedback loop, the kanban tracker, Analytics/Settings screens, real touchscreen
   testing (only mouse-drag verified), and real PWA installability. See `server/README.md`'s
   checklist for what's still open on the backend: a Playwright fallback for inconclusive liveness
   checks, per-domain rate-limit throttling, a settings route that would call
   `bootstrapSchedulers()` reactively. See `ROADMAP-APP-V2.md` for the consolidated, up-to-date
   state/decisions/open-doubts audit and the reordered next-steps plan — check it (and both
   READMEs) fresh each session rather than trusting this note, since those are the one place this
   can't silently drift.

Note: this section lives in `CLAUDE.md` (not `modes/_custom.md`) specifically so it travels with
`git clone`/Codespaces — `modes/_custom.md` is gitignored (local-machine-only by design, see its
own header), which defeats the point of "read this automatically on a fresh clone." The tradeoff:
`CLAUDE.md` is technically a system-layer file per DATA_CONTRACT.md, so a future
`node update-system.mjs apply` could overwrite this section — if that happens, just ask the agent
to re-add it (or re-add it yourself from this history).
