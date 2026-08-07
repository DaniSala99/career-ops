# Full job-description fetch, tiered by cost

**Date:** 2026-08-07
**Status:** approved, implementing

## Problem

The daily/manual pipeline (`runDailyPipelineForUser`) requires `jobs.descriptionRaw` to run the
zero-LLM prescore gate and, past that, the LLM evaluate step. Most ATS scan providers only return
list-page metadata (title/company/URL), not the full posting body — confirmed live: of 86,384
scanned jobs, only 2,648 (all from Lever, whose list API already includes `descriptionPlain`
"for free") have a description. A real "Cerca ora" run with a single broad title filter
("engineer") found 150 matching candidates (after today's `MAX_CANDIDATES_PER_RUN` cap) and
**none** had a description — all excluded before ever reaching evaluate.

Verified live against the real APIs (not assumed) which providers can supply the full text and
at what cost:

| Provider | Share of `jobs` | Description available how |
|---|---|---|
| Workday | 68,116 (79%) | Not in the list response; a separate per-job JSON endpoint (`GET {origin}/wday/cxs/{tenant}/{site}{externalPath}` → `jobPostingInfo.jobDescription`) returns it — confirmed live against a real Akumin posting (7,417 chars). |
| Greenhouse | 6,530 (8%) | List endpoint supports `?content=true` in the **same request** — confirmed live against a real Anthropic posting (`content`, 9,098 chars of entity-encoded HTML). |
| Ashby | 4,113 (5%) | List endpoint **already returns** `descriptionPlain` (5,905 chars, confirmed live against a real Sierra posting) — the provider module just never reads it. |
| Lever | 4,078 (5%) | Already works today (`descriptionPlain` read in `providers/lever.mjs`). |
| Other | 3,547 (4%) | No known free or per-job API path — needs a generic fallback. |

## Scope

### Tier 1 — free at scan time (providers/greenhouse.mjs, providers/ashby.mjs)

No extra request, no new pipeline code — the existing `description` field on a provider's
returned job objects already flows straight through `run-scan.mjs` into `jobs.description_raw`
(same mechanism Lever already uses).

- `providers/ashby.mjs`: add `description: typeof j.descriptionPlain === 'string' ? j.descriptionPlain : ''`
  to the mapped job object. Already plain text — no HTML to strip.
- `providers/greenhouse.mjs`: append `?content=true` to the resolved list URL; map
  `description: htmlToPlainText(j.content || '')`.
- New shared `htmlToPlainText(html)` in `providers/_html-entities.mjs` (which already centralizes
  entity decoding specifically to avoid the duplicated-regex drift risk its own header comment
  describes — roughly ten providers duplicate their own strip-tags regex today; this adds one
  more consumer instead of an eleventh copy): strip tags, decode entities (reusing the existing
  `decodeEntities`), collapse whitespace, trim.

Benefits every future scan (scheduled or `scan.mjs`/`scan-ats-full.mjs`) automatically — no
pipeline changes needed for this tier.

### Tier 2a — Workday per-job JSON fetch (providers/workday.mjs)

New export `fetchWorkdayJobDescription(url)`:
- Parse `url` (`https://{tenant}.{host}.myworkdayjobs.com/{site}{externalPath}`) into
  `{origin, tenant, site, externalPath}` — reject any hostname not ending in
  `.myworkdayjobs.com` (same allowlist-by-hostname posture every other provider already uses,
  e.g. `assertGreenhouseUrl`/`assertLeverUrl`/`assertAshbyUrl`).
- `fetchJson(`${origin}/wday/cxs/${tenant}/${site}${externalPath}`)` (the standalone export from
  `providers/_http.mjs`, already used by every provider — no new HTTP plumbing).
- Return `htmlToPlainText(data.jobPostingInfo?.jobDescription || '')`, or `null` if absent/short.

Not called from `workday.mjs`'s own `fetch()` (the list step) — Tier 2 is deliberately never part
of the scan step, which stays "zero extra per-job request" (the same principle
`providers/_types.js` already documents for the `description` field). Called only from the
pipeline orchestration below, bounded to the small candidate set that already survived filtering.

### Tier 2b — generic fallback via the shared headless browser

New `server/src/modules/pipeline/fetch-jd-fallback.mjs`, `fetchJdViaBrowser(url)`:
- Reuses `lib/headless-browser.mjs`'s shared Chromium singleton (already built for
  `modules/liveness/browser-fallback.mjs` and `modules/apply-analysis/form-inspector.mjs` — a
  third consumer, no new browser-lifecycle code).
- Navigates, reads `document.body.innerText`, closes the page/context.
- Returns the text only if it clears the same `MIN_JD_LENGTH` (200 chars) threshold
  `modules/tailor`'s `InsufficientJdError` already uses elsewhere, else `null`.

New `MAX_BROWSER_JD_FETCHES_PER_RUN` config (default 30) — a shared counter checked before each
browser attempt during the concurrent pass below; once reached, remaining candidates simply keep
`descriptionRaw: null` for this run (picked up next run, same "not lost" pattern
`MAX_CANDIDATES_PER_RUN`/the budget-stop already use). This tier is the slow, latency-risky one
(real browser navigation) — the cap exists specifically so this doesn't reopen the proxy-timeout
problem `MAX_CANDIDATES_PER_RUN`/liveness concurrency just fixed.

### Orchestration — modules/pipeline/fetch-jd.mjs

```js
export async function ensureJobDescription(job) {
  if (job.descriptionRaw && job.descriptionRaw.length >= MIN_JD_LENGTH) return job.descriptionRaw;
  let text = null;
  if (isWorkdayUrl(job.url)) {
    text = await fetchWorkdayJobDescription(job.url).catch(() => null);
  }
  if (!text) {
    text = await tryBrowserFallback(job.url); // no-op past MAX_BROWSER_JD_FETCHES_PER_RUN
  }
  if (text && text.length >= MIN_JD_LENGTH) {
    await updateJobDescription(job.id, text); // jobs is global (D1) — every user benefits once fetched
    return text;
  }
  return null;
}
```

`updateJobDescription(jobId, text)` — new function in `modules/scan/jobs-repo.mjs`, a plain
`UPDATE jobs SET description_raw = ...`.

### Wiring into run-user-pipeline.mjs

Folded into the concurrent pre-pass added earlier today for liveness (same `mapWithConcurrency`
call, same `LIVENESS_CONCURRENCY`): for each candidate, after liveness resolves and only if not
`expired`, call `ensureJobDescription(job)` and carry the (possibly freshly fetched) description
into the sequential prescore/evaluate loop that follows — the in-memory `job` object is patched
with the result so `passesZeroLlmPrescore` sees it immediately, not just on the next run.

## Verification plan

- `node --check` on every new/changed file.
- Live, real API calls (no mocking) for Tier 1/2a: re-run a real scan against Anthropic
  (Greenhouse) and Sierra (Ashby) portals, confirm `jobs.description_raw` populated; a direct call
  to `fetchWorkdayJobDescription` against a real stored Workday job URL, confirm real text
  returned.
- Live pipeline run through the actual forwarded Codespace URL (the exact reproduction path for
  today's original bug) with the same "engineer" search profile — confirm total wall time stays
  well under the ~100s proxy-timeout ceiling identified earlier today, and that `evaluated` (or at
  least `prescoreExcluded` shrinking / real descriptions present) reflects real progress instead
  of 150/150 excluded for lack of a description.

## Out of scope

- Backfilling `descriptionRaw` for the 83,736 already-scanned jobs that predate this change — they
  get filled in lazily, one pipeline run at a time, as they're encountered as candidates (same
  "not lost, just deferred" philosophy as the rest of this pipeline).
- A dedicated per-job API fetcher for any provider beyond Workday/Greenhouse/Ashby/Lever — the
  generic browser fallback (Tier 2b) covers everything else uniformly for now.
- Any change to `scan.mjs`/`scan-ats-full.mjs` themselves — Tier 2 stays pipeline-only, never part
  of the bulk scan step.
