@AGENTS.md

<!-- Add Claude Code-specific guidance here only when it has no AGENTS.md counterpart. -->

## Current fork priority: the multi-user "job swipe" service

This fork (DaniSala99/career-ops) is actively building a multi-user backend service on top
of the upstream career-ops CLI tool — see `@ROADMAP-APP.md` for the full plan (imported below)
and `server/DECISIONS.md` for the architectural decisions already made.

@ROADMAP-APP.md

**At the start of every session in this repo**, before doing anything else:

1. Read `server/README.md` — it lists what's already built and tested end-to-end (Fastify
   backend, multi-user Postgres schema, scan + liveness modules wired to real ATS data) and
   what's still missing (see its "Cosa manca ancora" checklist).
2. Treat continuing this roadmap as the default task, unless the user explicitly asks for
   something else (e.g. a normal career-ops evaluation/scan/apply run against their own job
   search — that workflow still works as documented in AGENTS.md).
3. The next unbuilt piece, per the roadmap, is the `evaluate` module (Anthropic API call with
   the economy→premium funnel described in ROADMAP-APP.md Fase 2 and server/DECISIONS.md D4).

Note: this section lives in `CLAUDE.md` (not `modes/_custom.md`) specifically so it travels with
`git clone`/Codespaces — `modes/_custom.md` is gitignored (local-machine-only by design, see its
own header), which defeats the point of "read this automatically on a fresh clone." The tradeoff:
`CLAUDE.md` is technically a system-layer file per DATA_CONTRACT.md, so a future
`node update-system.mjs apply` could overwrite this section — if that happens, just ask the agent
to re-add it (or re-add it yourself from this history).
