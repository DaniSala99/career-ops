# Reverse-ATS scan integration — design

**Date:** 2026-08-05
**Status:** approved by user, pending implementation plan

## Problem

The multi-user swipe-web app's job discovery (`modules/scan`, D1 in `server/DECISIONS.md`) scans a
curated company list (`portals.yml`, falls back to `templates/portals.example.yml` — 115 companies,
all AI/ML/tech, inherited from this project's original AI-job-search use case). A real user
(Daniele) set up a search profile for *"ingegnere ambientale"* (environmental engineer) in Milano —
a field and geography the tracked company list was never built for — and got zero candidates.

Two separate root causes were found for that symptom:

1. **Immediate, mechanical:** the shared `jobs` table hadn't been refreshed since 2026-07-21/22.
   `findCandidateJobs` filters on a 14-day recency window before it even checks title/location
   match, so by 2026-08-05 every row had aged out regardless of relevance. A fresh scan fixes this
   independent of anything below.
2. **Structural:** even a fresh scan against the *same* 115-company AI/tech list would very likely
   still return ~0 environmental-engineering results, because those companies don't hire for that
   field. This document is about that second problem.

## Decision

Wire the CLI's existing reverse-ATS discovery script (`scan-ats-full.mjs`, root of the repo, part
of #230) into the server as a new **shared, scheduled scan job** — not a curated company list, and
not a per-user scan. It walks every company across 4 already-supported ATS providers (Greenhouse,
Lever, Ashby, Workday) instead of a fixed list, and writes into the existing `jobs` table with no
title/location filtering applied at scan time. The existing per-user `search_profiles` matching
(`candidates.mjs`'s `findCandidateJobs`, unchanged) does the refinement downstream, exactly as it
already does for the curated-company scan's results.

### Alternatives considered

- **Curate a company list of real environmental-engineering/utility/renewables employers instead.**
  Cheaper (config-only, no new scan mechanism) and evidenced to reach at least some real relevant
  postings (see "Known limitation" below — WSP Italy is confirmed on Teamtailor, already in this
  project's 57-provider registry). The user preferred building the automatic mechanism now instead;
  this remains the faster, more targeted fast-follow for this specific field and should be revisited
  if the reverse-ATS mechanism under-delivers as expected (see below).
- **A genuinely separate reverse-ATS scan per active user**, using only that user's own
  `search_profiles` terms as the walk's filter. Initially preferred (a user's stated intuition that
  results should be "divided user by user"), but set aside once we confirmed
  `scan-ats-full.mjs` applies its title/location filter *after* fetching each company's job
  listings (`opts.titleFilter(job.title)` inside the per-job loop, not at company-selection time) —
  meaning the expensive part (walking every company, fetching every listing) is identical whether
  filtered per-user or not. A separate scan per user would re-fetch the exact same data N times for
  no additional relevance, while adding N× the request volume against ATS hosts this project already
  has explicit "courtesy throttling" logic to avoid overloading (`run-scan.mjs`'s per-provider
  concurrency caps). The shared-scan design produces the identical end-user outcome (each user's
  results still refined to their own profile, via the *existing* downstream matching) with none of
  that redundancy.

### Known limitation (recorded up front, not discovered later)

Real research done before finalizing this design found that employers actually relevant to
Daniele's field sit on ATS platforms *outside* the 4 this mechanism walks:

- **WSP Italy** (environmental engineering, Milano) → Teamtailor
- **Stantec** (environmental consulting) → SelectMinds
- **Webuild** → custom in-house careers portal

Teamtailor is already in this project's 57-provider registry (`providers/teamtailor.mjs`) — it's
just not one of the 4 providers `scan-ats-full.mjs`'s reverse-discovery mode supports. SelectMinds
and Webuild's custom portal aren't supported by anything in this project at all. **This mechanism
will very likely under-deliver specifically for environmental engineering in Italy** — Greenhouse/
Lever/Ashby/Workday skew heavily toward US/global tech, which is exactly why the original 115-company
list is all AI companies. It may still surface genuinely new results for other users/fields closer to
that skew. The curated-list alternative above (leveraging the already-registered Teamtailor provider)
remains the more targeted fix for Daniele's specific field and should be considered as a near-term
follow-up regardless of how this mechanism performs.

## Architecture

A new function, `runReverseAtsScan()`, in a new file `server/src/modules/scan/run-scan-ats-full.mjs`
(sibling to the existing `run-scan.mjs`) — not a copy of `scan-ats-full.mjs`, an adaptation that
reuses the same underlying pieces both it and the regular scan already depend on:

- `providers/greenhouse.mjs` / `lever.mjs` / `ashby.mjs` / `workday.mjs` — unchanged, same fetch
  logic already used by `modules/scan`'s curated scan.
- The company-directory dataset fetch + its existing 24h on-disk cache
  (`data/cache/ats-companies/`, `CACHE_TTL_HOURS` in `scan-ats-full.mjs`) — reused as-is; the server
  process already does direct relative imports to root-level scripts (D3), same pattern.
- The same `upsertJobs`/`jobs_url_unique` write path `run-scan.mjs` already uses — a job discovered
  by both the curated scan and this one merges into a single row, never duplicated.

**Not reused as-is:** `scan-ats-full.mjs`'s flat `CONCURRENCY=20` and its title/location filtering
at write time (both CLI-specific — see below).

## Data flow

For each of the 4 providers:

1. Fetch that provider's company directory (cached dataset, 24h TTL — a second run the same day
   costs nothing extra).
2. For each company, fetch its live job listings via the existing provider module.
3. Keep only postings within a recency window (`REVERSE_ATS_SCAN_SINCE_DAYS`, default 3 — matching
   `scan-ats-full.mjs`'s own default; a daily job has no use for old postings). **No title/location
   filtering** — that's the point of the shared-scan decision above.
4. Upsert every kept posting into `jobs` via the existing upsert-by-URL function.

Nothing downstream changes. `findCandidateJobs` (`modules/pipeline/candidates.mjs`) already filters
the (now larger) `jobs` table against each active user's `search_profiles` — Daniele's Milano/
ingegnere-ambientale profile, and everyone else's, automatically see a bigger pool with zero new
per-user code.

## Scheduling & config

`bootstrapSchedulers()` (`modules/pipeline/queue.mjs`) registers a new BullMQ job,
`global-scan-reverse-ats`, alongside the existing `global-scan` — shared/global, not per-user,
consistent with D1. New env vars in `server/src/config.mjs` (same validation pattern as the rest of
the file):

- `REVERSE_ATS_SCAN_CRON` — default `0 7 * * *` (an hour after the default `SCAN_CRON`'s `0 6 * * *`,
  so the two don't compete for DB/network resources in the same window).
- `REVERSE_ATS_SCAN_SINCE_DAYS` — default `3`.

No per-user settings — this is global infrastructure, like the existing scan.

## Rate-limiting & error handling

- **Per-provider courtesy throttling**, reusing the exact pattern already built and verified for
  `run-scan.mjs`: entries grouped by provider id, capped concurrency per group, different providers
  run in parallel with each other. Replaces the CLI script's flat `CONCURRENCY=20`.
- **Per-company/per-job isolation**: one company's fetch failure (dead board, malformed response) is
  caught, logged, and counted — never aborts the run, matching `run-scan.mjs`'s `entriesFailed`
  counter and `run-user-pipeline.mjs`'s per-candidate try/catch.

**Named risk, not assumed away:** walking every company across 4 providers with no title filter is a
materially larger operation than the current ~100-company curated scan (~5292 jobs written in ~20s).
This could run considerably longer and add considerably more rows to `jobs` daily on its first real
run. The existing zero-LLM prescore (`prescore.mjs`) and daily per-user budget cap (`budget.mjs`,
Fase 2) already protect against runaway LLM spend regardless of pool size — but first-run timing and
row volume should be observed directly, not assumed safe in advance.

## Testing & verification plan

Consistent with this project's established practice (real infra, never mocked, per
`server/README.md`'s pattern throughout):

1. `runReverseAtsScan()` run live against real Postgres for one provider first (Greenhouse), before
   enabling all four — confirm real rows land in `jobs`, correctly deduped via `jobs_url_unique`
   against anything the curated scan already wrote for the same URL.
2. A full end-to-end pass: run the new scan, then run the daily pipeline (or the existing manual
   "cerca ora" trigger) for Daniele's real account, and confirm whether `ingegnere ambientale`/
   Milano candidates actually surface — the real test of whether this solved the original problem,
   not just that rows got written.
3. Per-provider throttling verified the same way `run-scan.mjs`'s was originally verified: confirm
   concurrent requests to a shared host stay capped, not just that the code compiles.
4. Failure isolation verified against at least one real broken/dead company board — confirm it's
   caught and counted (`errors[]`/a fail counter), not fatal to the run.
5. Report the outcome of step 2 honestly regardless of result — if it under-delivers as the "Known
   limitation" section above predicts, that's expected, not a sign of a bug, and should point back to
   the curated-list alternative as the next real step for this specific field.

## Out of scope for this change

- The curated-company-list alternative (deferred, see above).
- Any change to the existing curated scan (`modules/scan/run-scan.mjs`) or its company list.
- Per-user search_profile changes — `findCandidateJobs`'s matching logic is reused unchanged.
- New ATS providers beyond the 4 `scan-ats-full.mjs` already supports (SelectMinds, custom portals,
  etc. remain unreachable regardless of this change).
