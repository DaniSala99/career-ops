# Reverse-ATS Scan Integration Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wire the CLI's reverse-ATS discovery script (`scan-ats-full.mjs`) into the server as a new
shared, scheduled scan job that walks every company on Greenhouse/Lever/Ashby/Workday's public
directories and writes fresh postings straight into the existing `jobs` table — no title/location
filtering at scan time — so the existing per-user `search_profiles` matching has a much larger pool
to refine, without duplicating any fetch logic.

**Architecture:** A new `runReverseAtsScan()` in `server/src/modules/scan/run-scan-ats-full.mjs`
reuses `scan-ats-full.mjs`'s existing per-provider walk pieces (exported for reuse, not copied) and
`run-scan.mjs`'s existing `upsertJob`/per-provider-throttling pattern. It becomes a new BullMQ job
type (`global-scan-reverse-ats`) scheduled alongside the existing `global-scan`, plus a manual
`POST /reverse-ats` trigger for testing.

**Tech Stack:** Node.js (`.mjs`), Fastify, BullMQ, Drizzle/Postgres — all existing, no new
dependencies.

**Full design detail:** `docs/superpowers/specs/2026-08-05-reverse-ats-scan-integration-design.md`
(approved). This plan implements it task-by-task; consult the spec for the *why* behind each
decision, this plan is the *how*.

## Global Constraints

- **This project has no JS test framework** (no `*.test.mjs`, no `test` script in
  `server/package.json`). Follow the codebase's own established verification pattern instead of
  introducing one: `node --check` for syntax on every touched file, then live verification via
  `curl`/direct Node scripts against the real dev Postgres (already running in this environment) —
  never mocked. Each task's "test" steps reflect this.
- **Never fabricate, never guess a provider's return shape** — every field name used in this plan
  (`raw.url`, `raw.title`, `raw.company`, `raw.location`, `raw.remote`, `raw.description`,
  `raw.postedAt`) is copied from the *already-working* `run-scan.mjs`'s `normalizeListing` and
  `scan-ats-full.mjs`'s existing usage of the same provider `.fetch()` calls — not assumed.
- **`jobs.provider` must stay a plain provider id** (`'greenhouse'`/`'lever'`/`'ashby'`/`'workday'`),
  never a CLI-specific suffixed variant like `scan-ats-full.mjs`'s own `'greenhouse-full'` bookkeeping
  field — `modules/apply-analysis/vendor-heuristic.mjs` and other code already key off this column
  expecting the plain provider module id.
- **Dev server**: already running via `npm run dev` (`node --watch src/app.mjs`) on `localhost:3000`,
  with Postgres/Redis up via `npm run infra:up`. `--watch` picks up every file change automatically.
- **Dev auth session**: `dev@career-ops.local` / `localdev12345`. Get a fresh cookie jar with:
  ```bash
  curl -s -c /tmp/dev-session.txt -X POST http://localhost:3000/api/auth/sign-in/email \
    -H 'content-type: application/json' \
    -d '{"email": "dev@career-ops.local", "password": "localdev12345"}' -o /dev/null -w "login: %{http_code}\n"
  ```
- **The real target user for the final proof is Daniele's own account** (`saladaniele99@outlook.com`,
  user id `da160953-9947-4304-a8f7-5687cabeaa57`), whose active search profile is
  `{"titles": ["ingegnere ambientale"], "locations": ["Milano"], "remote_policy": "hybrid"}` — Task 6
  checks candidates surface for *this* account, not just the dev seed user.
- **Live network calls to real ATS APIs are expected and required** — this project's verification
  convention (see `server/README.md` throughout) is real infra, never mocked, for anything that
  doesn't need a paid API key. Greenhouse/Lever/Ashby/Workday's public APIs need no key.

---

## File Structure

- **Modify:** `scan-ats-full.mjs` (repo root) — make `CACHE_DIR` resolve independent of the
  process's cwd (needed since the server's cwd is `server/`, not the repo root), and export `SOURCES`
  + `loadCompanyList` for reuse (`classifyPostingDate` and `sampleCompanies` are already exported).
- **Create:** `server/src/modules/scan/run-scan-ats-full.mjs` — `runReverseAtsScan()`, the new
  scan function.
- **Modify:** `server/src/config.mjs` — add `REVERSE_ATS_SCAN_CRON` / `REVERSE_ATS_SCAN_SINCE_DAYS`.
- **Modify:** `server/src/modules/pipeline/queue.mjs` — add the new scheduler.
- **Modify:** `server/src/modules/pipeline/processor.mjs` — dispatch the new job name.
- **Modify:** `server/src/modules/scan/routes.mjs` — add `POST /reverse-ats` manual trigger.

---

### Task 1: Make `scan-ats-full.mjs`'s cache reusable from the server

**Files:**
- Modify: `scan-ats-full.mjs` (repo root)

**Interfaces:**
- Produces: `SOURCES` (exported object, keys `'greenhouse'|'lever'|'ashby'|'workday'`, each
  `{provider, dataset, toEntry}`), `loadCompanyList(name, url)` (exported async function, returns
  `{list: Array, status: 'ok'|'stale'|'empty'}`) — both consumed by Task 2.
- Already exported, unchanged: `classifyPostingDate(job, cutoff)`, `sampleCompanies(list, limit, shuffle)`.

- [ ] **Step 1: Read the current top of the file to confirm exact line numbers before editing**

```bash
cd /workspaces/career-ops
sed -n '30,60p' scan-ats-full.mjs
```

Confirm you see `import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';`
and `const CACHE_DIR = 'data/cache/ats-companies';` — if line numbers differ from this plan's
description, that's fine, just edit the matching content, not a fixed line number.

- [ ] **Step 2: Make `CACHE_DIR` resolve to an absolute, cwd-independent path**

Change:
```js
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { pathToFileURL } from 'url';
import path from 'path';
```
to:
```js
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { pathToFileURL, fileURLToPath } from 'url';
import path from 'path';
```

Change:
```js
const CACHE_DIR = 'data/cache/ats-companies';
```
to:
```js
// Absolute, independent of the caller's cwd — this script is invoked both as
// `node scan-ats-full.mjs` from the repo root (cwd = repo root, where the
// relative form used to resolve correctly by coincidence) and imported by
// server/src/modules/scan/run-scan-ats-full.mjs (cwd = server/, where the old
// relative form would have silently written/read a different, wrong
// directory and defeated the whole point of caching across both callers).
const CACHE_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data/cache/ats-companies');
```

- [ ] **Step 3: Export `SOURCES` and `loadCompanyList`**

Change:
```js
const SOURCES = {
```
to:
```js
export const SOURCES = {
```

Change:
```js
async function loadCompanyList(name, url) {
```
to:
```js
export async function loadCompanyList(name, url) {
```

- [ ] **Step 4: `node --check` the file**

```bash
cd /workspaces/career-ops && node --check scan-ats-full.mjs
```
Expected: no output (clean).

- [ ] **Step 5: Confirm the CLI script's own behavior is unchanged (real network, dry-run, read-only)**

```bash
cd /workspaces/career-ops
node scan-ats-full.mjs --dry-run --ats greenhouse --limit 5 --json
```
Expected: valid JSON on stdout with `"sources":["greenhouse"]`, `"companiesScanned":5` (or fewer if
the dataset has fewer than 5 — check `"companiesAvailable"` too), `"saved":false` (dry-run). This
confirms the cache-path fix didn't break normal CLI usage. If a `data/cache/ats-companies/greenhouse.json`
file didn't already exist, confirm this run created it at the repo-root path (not inside `server/`):
```bash
ls -la /workspaces/career-ops/data/cache/ats-companies/greenhouse.json
```

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add scan-ats-full.mjs
git commit -m "$(cat <<'EOF'
Make scan-ats-full.mjs's cache path cwd-independent, export reusable pieces

Prep for wiring this into the server (a different cwd than the CLI's repo
root) — CACHE_DIR now resolves from the script's own file location instead
of process.cwd(), and SOURCES/loadCompanyList are exported so the server
can reuse the exact same company-directory walk instead of duplicating it.
No behavior change for existing CLI usage (verified with a live dry-run).

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 2: `runReverseAtsScan()` — the core scan function

**Files:**
- Modify: `server/src/modules/scan/run-scan.mjs`
- Create: `server/src/modules/scan/run-scan-ats-full.mjs`

**Interfaces:**
- Consumes: `SOURCES`, `loadCompanyList`, `classifyPostingDate`, `sampleCompanies` (all from Task 1's
  `../../../../scan-ats-full.mjs`); `makeHttpCtx` (from `../../../../providers/_http.mjs`, already used
  by `server/src/modules/scan/providers.mjs`); `upsertJob` (from `./jobs-repo.mjs`); `normalizeListing`
  (from `./run-scan.mjs`, exported by this task's own Step 1 below — not yet exported as of Task 1);
  `config` (from `../../config.mjs` — `config.pipeline.reverseAtsScanSinceDays`, added in Task 3.
  Task 2 can be written and tested with an explicit `sinceDays` override before Task 3 lands the
  config default).
- Produces: `normalizeListing(raw, entry, providerId)` now exported from `run-scan.mjs` (was a local,
  unexported function — this task's own module needs the exact same field mapping, so it's exported
  and reused instead of redefined, avoiding a near-duplicate 10-line function in two files).
  `runReverseAtsScan(opts?: {sinceDays?: number, limit?: number, providers?: string[]}) =>
  Promise<{companiesScanned: number, companiesFailed: number, jobsFound: number, jobsUpserted: number,
  droppedStale: number, droppedUndated: number, datasetStatus: Record<string,string>,
  errors: Array<{provider: string, company: string, error: string}>}>` — consumed by Task 4
  (processor dispatch) and Task 5 (manual route).

- [ ] **Step 1: Export `normalizeListing` from `run-scan.mjs`**

In `server/src/modules/scan/run-scan.mjs`, find:
```js
function normalizeListing(raw, entry, providerId) {
```
Change to:
```js
// Exported so run-scan-ats-full.mjs (the reverse-ATS discovery walk) can
// produce jobs in the exact same shape without redefining this mapping —
// both scan mechanisms write into the same `jobs` table and must agree on
// how a provider's raw listing becomes a row.
export function normalizeListing(raw, entry, providerId) {
```

Run `node --check src/modules/scan/run-scan.mjs` (from `server/`) — expected: no output. This is the
only change to this file; `runScan()`'s own behavior and every other function in it are untouched.

- [ ] **Step 2: Write `server/src/modules/scan/run-scan-ats-full.mjs`**

```js
import { SOURCES, loadCompanyList, classifyPostingDate, sampleCompanies } from '../../../../scan-ats-full.mjs';
import { makeHttpCtx } from '../../../../providers/_http.mjs';
import { upsertJob } from './jobs-repo.mjs';
import { normalizeListing } from './run-scan.mjs';
import { config } from '../../config.mjs';

// Same courtesy throttle value as run-scan.mjs's PER_PROVIDER_CONCURRENCY —
// here each provider's own company list is already homogeneous (one shared
// ATS host per provider), so no bucketing-by-resolved-id step is needed: the
// SOURCES key itself already tells us which host a batch of entries shares.
// Different providers' walks run fully in parallel with each other (see the
// Promise.all below); only entries within the SAME provider are throttled
// against each other.
const PER_PROVIDER_CONCURRENCY = 3;

async function mapWithConcurrency(items, limit, fn) {
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      await fn(items[i]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

/**
 * Walks every company on Greenhouse/Lever/Ashby/Workday's public directories
 * (scan-ats-full.mjs's SOURCES, company lists cached 24h) and upserts every
 * fresh posting into the shared `jobs` table — deliberately NO title/location
 * filter at scan time (see docs/superpowers/specs/2026-08-05-reverse-ats-scan-integration-design.md's
 * "Alternatives considered" for why: the fetch cost is identical whether
 * filtered here or downstream, so filtering downstream via the existing
 * per-user search_profiles matching — modules/pipeline/candidates.mjs,
 * unchanged by this function — produces the identical end result without
 * needing anything new here).
 *
 * @param {{sinceDays?: number, limit?: number, providers?: string[]}} [opts]
 *   sinceDays: recency cutoff, defaults to config.pipeline.reverseAtsScanSinceDays.
 *   limit: optional per-provider company cap (testing/manual-trigger use —
 *     the scheduled job never passes this, so a real daily run always walks
 *     every company in each provider's directory).
 *   providers: optional subset of SOURCES keys to walk (default: all four).
 * @returns {Promise<{companiesScanned: number, companiesFailed: number,
 *   jobsFound: number, jobsUpserted: number, droppedStale: number,
 *   droppedUndated: number, datasetStatus: Record<string,string>,
 *   errors: Array<{provider: string, company: string, error: string}>}>}
 */
export async function runReverseAtsScan(opts = {}) {
  const sinceDays = opts.sinceDays ?? config.pipeline.reverseAtsScanSinceDays;
  const cutoff = Date.now() - sinceDays * 86_400_000;
  const ctx = { ...makeHttpCtx(), sinceMs: cutoff, includeUndated: false };
  const providerIds = opts.providers?.length ? opts.providers : Object.keys(SOURCES);

  const summary = {
    companiesScanned: 0,
    companiesFailed: 0,
    jobsFound: 0,
    jobsUpserted: 0,
    droppedStale: 0,
    droppedUndated: 0,
    datasetStatus: {},
    errors: [],
  };

  await Promise.all(providerIds.map(async (providerId) => {
    const source = SOURCES[providerId];
    if (!source) return; // unknown id in opts.providers — silently skipped, same as scan-ats-full.mjs's own validation would catch at the CLI layer
    const { list, status } = await loadCompanyList(providerId, source.dataset);
    summary.datasetStatus[providerId] = status;
    const capped = opts.limit ? sampleCompanies(list, opts.limit) : list;
    const entries = capped.map(source.toEntry).filter(Boolean);

    await mapWithConcurrency(entries, PER_PROVIDER_CONCURRENCY, async (entry) => {
      summary.companiesScanned += 1;
      let jobs;
      try {
        jobs = await source.provider.fetch(entry, ctx);
      } catch (err) {
        summary.companiesFailed += 1;
        summary.errors.push({ provider: providerId, company: entry.name, error: err.message });
        return;
      }
      for (const raw of jobs) {
        if (!raw.url || !raw.title) continue;
        summary.jobsFound += 1;
        const dateClass = classifyPostingDate(raw, cutoff);
        if (dateClass === 'stale') { summary.droppedStale += 1; continue; }
        if (dateClass === 'undated') { summary.droppedUndated += 1; continue; }
        await upsertJob(normalizeListing(raw, entry, providerId));
        summary.jobsUpserted += 1;
      }
    });
  }));

  return summary;
}
```

Note `normalizeListing(raw, entry, providerId)` — three arguments, matching `run-scan.mjs`'s real
signature (Step 1 exported it unchanged). `entry` is already in scope inside the `mapWithConcurrency`
callback, so `raw.company || entry.name`'s existing fallback in `normalizeListing` works identically
here to how it already works in `run-scan.mjs` — a company whose listing omits its own name still
gets `entry.name` (the SOURCES-derived company slug) instead of an empty string.

- [ ] **Step 3: `node --check` both touched files**

```bash
cd /workspaces/career-ops/server
node --check src/modules/scan/run-scan.mjs
node --check src/modules/scan/run-scan-ats-full.mjs
```
Expected: no output from either.

- [ ] **Step 4: Temporary hardcoded-`sinceDays` live test — one provider, small limit, before Task 3's config exists**

Since `config.pipeline.reverseAtsScanSinceDays` doesn't exist until Task 3, pass `sinceDays`
explicitly so this test doesn't crash on `undefined`. Write a throwaway script (not committed —
same one-off-script convention already used elsewhere in this project's verification history):

```bash
cat > /tmp/test-reverse-scan.mjs << 'EOF'
import { runReverseAtsScan } from '/workspaces/career-ops/server/src/modules/scan/run-scan-ats-full.mjs';
const summary = await runReverseAtsScan({ providers: ['greenhouse'], limit: 10, sinceDays: 30 });
console.log(JSON.stringify(summary, null, 2));
process.exit(0);
EOF
cd /workspaces/career-ops/server && node /tmp/test-reverse-scan.mjs
```

Expected: real JSON output, `companiesScanned` up to 10 (Greenhouse only), `jobsUpserted` some
number ≥ 0 (a 30-day window on 10 real companies may or may not have fresh postings — 0 is a valid,
honest result, not a failure, as long as `companiesFailed`/`errors` don't show something broken).
`datasetStatus.greenhouse` should be `"ok"`.

- [ ] **Step 5: Confirm real rows landed in Postgres, correctly deduped against the curated scan**

```bash
docker exec career-ops-server-postgres-1 psql -U careerops -d careerops -c "
select provider, count(*) from jobs where provider = 'greenhouse' group by provider;"
```
Expected: a real count > 0 if `jobsUpserted` was > 0 in Step 4. Then re-run Step 4's script a second
time and confirm the count does NOT double (upsert-by-URL, not insert) — same `jobsUpserted` count
roughly (may differ slightly if new postings appeared between runs, but should not be 2x).

- [ ] **Step 6: Clean up the throwaway script**

```bash
rm /tmp/test-reverse-scan.mjs
```

- [ ] **Step 7: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/scan/run-scan.mjs server/src/modules/scan/run-scan-ats-full.mjs
git commit -m "$(cat <<'EOF'
Add runReverseAtsScan: reverse-ATS discovery wired into the server

New server/src/modules/scan/run-scan-ats-full.mjs walks every company on
Greenhouse/Lever/Ashby/Workday's public directories (reusing scan-ats-full.mjs's
SOURCES/loadCompanyList, exported in the prior commit) and upserts fresh
postings into the shared jobs table via the same upsertJob run-scan.mjs
uses — no title/location filter at scan time (see the design spec for why),
per-provider courtesy throttling matching run-scan.mjs's own pattern.
normalizeListing is now exported from run-scan.mjs and reused here instead
of being redefined, so both scan mechanisms agree on the field mapping from
one place.

Verified live against real Postgres: real Greenhouse companies walked, real
postings upserted, re-running the same scan correctly deduped by URL instead
of doubling the count.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 3: Config — `REVERSE_ATS_SCAN_CRON` / `REVERSE_ATS_SCAN_SINCE_DAYS`

**Files:**
- Modify: `server/src/config.mjs`

**Interfaces:**
- Produces: `config.pipeline.reverseAtsScanCron` (string, default `'0 7 * * *'`),
  `config.pipeline.reverseAtsScanSinceDays` (number, default `3`) — consumed by Task 4 (scheduler)
  and Task 2's `runReverseAtsScan` (already written to read the latter).

- [ ] **Step 1: Add the two new env vars to the zod schema**

In `server/src/config.mjs`, find:
```js
  SCAN_CRON: z.string().default('0 6 * * *'), // daily 06:00 UTC
  CANDIDATE_WINDOW_DAYS: z.coerce.number().int().positive().default(14),
```
Change to:
```js
  SCAN_CRON: z.string().default('0 6 * * *'), // daily 06:00 UTC
  // An hour after SCAN_CRON's default so the two global scans don't compete
  // for DB/network resources in the same window — see
  // docs/superpowers/specs/2026-08-05-reverse-ats-scan-integration-design.md.
  REVERSE_ATS_SCAN_CRON: z.string().default('0 7 * * *'),
  REVERSE_ATS_SCAN_SINCE_DAYS: z.coerce.number().int().positive().default(3),
  CANDIDATE_WINDOW_DAYS: z.coerce.number().int().positive().default(14),
```

- [ ] **Step 2: Expose them under `config.pipeline`**

Find:
```js
  pipeline: {
    scanCron: parsed.data.SCAN_CRON,
    candidateWindowDays: parsed.data.CANDIDATE_WINDOW_DAYS,
```
Change to:
```js
  pipeline: {
    scanCron: parsed.data.SCAN_CRON,
    reverseAtsScanCron: parsed.data.REVERSE_ATS_SCAN_CRON,
    reverseAtsScanSinceDays: parsed.data.REVERSE_ATS_SCAN_SINCE_DAYS,
    candidateWindowDays: parsed.data.CANDIDATE_WINDOW_DAYS,
```

- [ ] **Step 3: `node --check` and confirm the server (running with `--watch`) restarts cleanly**

```bash
cd /workspaces/career-ops/server && node --check src/config.mjs
sleep 2 && curl -s http://localhost:3000/health
```
Expected: `node --check` silent; `/health` returns `{"status":"ok","checks":{"db":"ok","redis":"ok"}}`
after the `--watch` reload (confirms no zod validation error on startup — a bad schema change would
otherwise crash the process on the next request, per `config.mjs`'s own `safeParse` throw).

- [ ] **Step 4: Confirm the new values actually resolve as expected**

```bash
cd /workspaces/career-ops/server
node --input-type=module -e "
import { config } from './src/config.mjs';
console.log(config.pipeline.reverseAtsScanCron, config.pipeline.reverseAtsScanSinceDays);
"
```
Expected: `0 7 * * * 3`

- [ ] **Step 5: Commit**

```bash
cd /workspaces/career-ops
git add server/src/config.mjs
git commit -m "$(cat <<'EOF'
Add REVERSE_ATS_SCAN_CRON/REVERSE_ATS_SCAN_SINCE_DAYS config

Same validation pattern as every other env var in config.mjs. Defaults an
hour after the existing SCAN_CRON so the two global scans don't compete for
resources in the same window.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 4: Scheduler registration + worker dispatch

**Files:**
- Modify: `server/src/modules/pipeline/queue.mjs`
- Modify: `server/src/modules/pipeline/processor.mjs`

**Interfaces:**
- Consumes: `config.pipeline.reverseAtsScanCron` (Task 3), `runReverseAtsScan` (Task 2).
- Produces: `REVERSE_ATS_SCAN_SCHEDULER_ID` (exported const), `upsertReverseAtsScanScheduler()`
  (exported async function) — both called from `bootstrapSchedulers()`.

- [ ] **Step 1: Add the new scheduler to `queue.mjs`**

Find:
```js
export const QUEUE_NAME = 'daily-pipeline';
export const GLOBAL_SCAN_SCHEDULER_ID = 'global-scan';
```
Change to:
```js
export const QUEUE_NAME = 'daily-pipeline';
export const GLOBAL_SCAN_SCHEDULER_ID = 'global-scan';
export const REVERSE_ATS_SCAN_SCHEDULER_ID = 'global-scan-reverse-ats';
```

Find:
```js
/** One fixed-schedule job that refreshes the shared `jobs` table (see run-scan.mjs). */
export async function upsertGlobalScanScheduler() {
  await queue.upsertJobScheduler(
    GLOBAL_SCAN_SCHEDULER_ID,
    { pattern: config.pipeline.scanCron },
    { name: 'global-scan', data: {}, opts: JOB_OPTS },
  );
}
```
Add right after it:
```js
/**
 * One fixed-schedule job that walks Greenhouse/Lever/Ashby/Workday's public
 * company directories and writes fresh postings into the same shared `jobs`
 * table (see run-scan-ats-full.mjs) — global, not per-user, same as
 * global-scan above (docs/superpowers/specs/2026-08-05-reverse-ats-scan-integration-design.md).
 */
export async function upsertReverseAtsScanScheduler() {
  await queue.upsertJobScheduler(
    REVERSE_ATS_SCAN_SCHEDULER_ID,
    { pattern: config.pipeline.reverseAtsScanCron },
    { name: 'global-scan-reverse-ats', data: {}, opts: JOB_OPTS },
  );
}
```

- [ ] **Step 2: Call it from `bootstrapSchedulers()`**

Find:
```js
export async function bootstrapSchedulers() {
  await upsertGlobalScanScheduler();
```
Change to:
```js
export async function bootstrapSchedulers() {
  await upsertGlobalScanScheduler();
  await upsertReverseAtsScanScheduler();
```

- [ ] **Step 3: Dispatch the new job name in `processor.mjs`**

Find:
```js
import { runScan } from '../scan/run-scan.mjs';
import { runDailyPipelineForUser } from './run-user-pipeline.mjs';
import { ingestGmailReplies } from '../gmail/ingest.mjs';
```
Change to:
```js
import { runScan } from '../scan/run-scan.mjs';
import { runReverseAtsScan } from '../scan/run-scan-ats-full.mjs';
import { runDailyPipelineForUser } from './run-user-pipeline.mjs';
import { ingestGmailReplies } from '../gmail/ingest.mjs';
```

Find:
```js
  switch (job.name) {
    case 'global-scan':
      return runScan();
```
Change to:
```js
  switch (job.name) {
    case 'global-scan':
      return runScan();
    case 'global-scan-reverse-ats':
      return runReverseAtsScan();
```

- [ ] **Step 4: `node --check` both files**

```bash
cd /workspaces/career-ops/server
node --check src/modules/pipeline/queue.mjs
node --check src/modules/pipeline/processor.mjs
```
Expected: no output.

- [ ] **Step 5: Live-verify the scheduler registers, against the real worker process**

The worker (`npm run worker` → `node --watch src/worker.mjs`) calls `bootstrapSchedulers()` on
startup, and — like the dev API server — runs with `--watch`, so once it's running it auto-restarts
(re-running `bootstrapSchedulers()`) on every file change. It is **not currently running** in this
environment (confirmed via `ps aux | grep worker.mjs` — nothing found), so start it fresh rather than
assuming it's already up; per this project's own documented "verify with `ps`, don't trust the
startup log" lesson, confirm the process is actually there before trusting its log output.

```bash
cd /workspaces/career-ops/server
ps aux | grep "worker.mjs" | grep -v grep
# if not running:
nohup npm run worker > /tmp/claude-1000/-workspaces-career-ops/0ded1174-2cd2-4d2d-ae6c-1fea8df7574b/scratchpad/worker.log 2>&1 &
disown
sleep 3
cat /tmp/claude-1000/-workspaces-career-ops/0ded1174-2cd2-4d2d-ae6c-1fea8df7574b/scratchpad/worker.log
```
Expected log line: `[worker] schedulers bootstrapped: {"scheduled":N,"removed":N,...}` (no error).

```bash
node --input-type=module -e "
import { Queue } from 'bullmq';
import { redis } from './src/redis.mjs';
const q = new Queue('daily-pipeline', { connection: redis });
const schedulers = await q.getJobSchedulers();
console.log(JSON.stringify(schedulers.filter(s => s.id.includes('scan')), null, 2));
process.exit(0);
"
```
Expected: an entry with `id: 'global-scan-reverse-ats'` and `pattern: '0 7 * * *'`, alongside the
existing `id: 'global-scan'` entry.

- [ ] **Step 6: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/pipeline/queue.mjs server/src/modules/pipeline/processor.mjs
git commit -m "$(cat <<'EOF'
Schedule the reverse-ATS scan as a new daily BullMQ job

global-scan-reverse-ats registers alongside the existing global-scan in
bootstrapSchedulers(), on its own REVERSE_ATS_SCAN_CRON (default an hour
later than SCAN_CRON). Verified live against the real worker process and
Redis: the scheduler registers with the correct pattern on startup.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 5: Manual trigger route

**Files:**
- Modify: `server/src/modules/scan/routes.mjs`

**Interfaces:**
- Consumes: `runReverseAtsScan` (Task 2).
- Produces: `POST /reverse-ats?providers=greenhouse,lever&limit=50&sinceDays=7` (all query params
  optional) — no new consumers within this plan; this is the manual/testing entry point Task 6 uses
  before the cron would otherwise fire.

- [ ] **Step 1: Add the route**

In `server/src/modules/scan/routes.mjs`, change:
```js
import { runScan } from './run-scan.mjs';

/**
 * POST /scan — run one scan pass over the shared tracked-companies list.
 * No auth/rate-limit guard yet (Fase 1 scaffold, manual testing only) — this
 * hits real external ATS APIs, so don't wire this into a public route or a
 * tight polling loop before Fase 2's scheduler + rate limiting land.
 */
export default async function scanRoutes(app) {
  app.post('/', async (_request, reply) => {
    try {
      const summary = await runScan();
      reply.code(summary.entriesFailed > 0 && summary.entriesFailed === summary.entriesScanned ? 502 : 200);
      return summary;
    } catch (err) {
      // Per-entry provider failures are collected in summary.errors and never
      // throw — reaching here means something broke outside that loop (e.g.
      // the DB write). Don't leak raw driver/query errors to the client.
      app.log.error({ err }, 'scan failed');
      reply.code(500);
      return { error: 'scan failed' };
    }
  });
}
```
to:
```js
import { runScan } from './run-scan.mjs';
import { runReverseAtsScan } from './run-scan-ats-full.mjs';

/**
 * POST /scan — run one scan pass over the shared tracked-companies list.
 * POST /reverse-ats — walk Greenhouse/Lever/Ashby/Workday's public company
 *   directories (run-scan-ats-full.mjs), same shared jobs table. Optional
 *   query params: providers (comma-separated subset, default all four),
 *   limit (per-provider company cap, default unlimited — the scheduled job
 *   never passes this), sinceDays (default config.pipeline.reverseAtsScanSinceDays).
 * No auth/rate-limit guard yet (Fase 1 scaffold, manual testing only) — both
 * hit real external ATS APIs, so don't wire either into a public route or a
 * tight polling loop before real rate limiting lands.
 */
export default async function scanRoutes(app) {
  app.post('/', async (_request, reply) => {
    try {
      const summary = await runScan();
      reply.code(summary.entriesFailed > 0 && summary.entriesFailed === summary.entriesScanned ? 502 : 200);
      return summary;
    } catch (err) {
      // Per-entry provider failures are collected in summary.errors and never
      // throw — reaching here means something broke outside that loop (e.g.
      // the DB write). Don't leak raw driver/query errors to the client.
      app.log.error({ err }, 'scan failed');
      reply.code(500);
      return { error: 'scan failed' };
    }
  });

  app.post('/reverse-ats', async (request, reply) => {
    const { providers, limit, sinceDays } = request.query;
    try {
      const summary = await runReverseAtsScan({
        providers: providers ? String(providers).split(',').map((s) => s.trim()).filter(Boolean) : undefined,
        limit: limit ? Number(limit) : undefined,
        sinceDays: sinceDays ? Number(sinceDays) : undefined,
      });
      reply.code(200);
      return summary;
    } catch (err) {
      app.log.error({ err }, 'reverse ATS scan failed');
      reply.code(500);
      return { error: 'reverse ATS scan failed' };
    }
  });
}
```

- [ ] **Step 2: `node --check`**

```bash
cd /workspaces/career-ops/server && node --check src/modules/scan/routes.mjs
```
Expected: no output.

- [ ] **Step 3: Live curl test — small, fast, one provider**

```bash
curl -s -X POST "http://localhost:3000/scan/reverse-ats?providers=greenhouse&limit=10&sinceDays=30"
```
(`scanRoutes` is registered with `prefix: '/scan'` in `app.mjs`, confirmed — this is the real path.)

Expected: `200` with real JSON matching Task 2 Step 3's shape (`companiesScanned` ≤ 10,
`datasetStatus.greenhouse: "ok"`).

- [ ] **Step 4: Commit**

```bash
cd /workspaces/career-ops
git add server/src/modules/scan/routes.mjs
git commit -m "$(cat <<'EOF'
Add POST /reverse-ats manual trigger for the reverse-ATS scan

Same no-auth Fase-1-scaffold pattern as the existing POST /scan — a manual
entry point for testing without waiting for REVERSE_ATS_SCAN_CRON, with
optional providers/limit/sinceDays query params for a fast, scoped run.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

### Task 6: Full live end-to-end verification — does this actually solve the reported problem?

**Files:** none (verification only, no code changes).

**Interfaces:** none produced; consumes everything from Tasks 1–5.

- [ ] **Step 1: Run the full reverse-ATS scan against real Postgres (all four providers, no cap)**

This will take considerably longer than Task 2's 10-company test (potentially many minutes — see the
spec's named risk about first-run volume/timing). Run it and capture the summary:

```bash
curl -s -X POST "http://localhost:3000/scan/reverse-ats" -m 1800 | tee /tmp/reverse-scan-summary.json
cat /tmp/reverse-scan-summary.json
```

Expected: a real summary with `datasetStatus` showing `"ok"` (or `"stale"`, acceptable if a dataset
URL is temporarily unreachable — not `"empty"` for all four, which would mean nothing was fetched at
all and needs investigating before continuing) for all four providers, `jobsUpserted` some real
number, `companiesFailed` a small fraction of `companiesScanned` (some dead boards in the public
dataset are expected and already accounted for — see the spec).

- [ ] **Step 2: Confirm real rows landed, broken down by provider**

```bash
docker exec career-ops-server-postgres-1 psql -U careerops -d careerops -c "
select provider, count(*), max(first_seen_at) from jobs group by provider order by count desc;"
```
Expected: `greenhouse`/`lever`/`ashby`/`workday` rows present with recent `first_seen_at` timestamps,
alongside whatever the curated scan (`run-scan.mjs`) already wrote under those same provider ids —
confirming both scan mechanisms write compatible, mergeable data into the same table (no schema
mismatch, no duplicate-provider-naming split like `'greenhouse'` vs `'greenhouse-full'`).

- [ ] **Step 3: The actual proof — does Daniele's real account now get candidates?**

```bash
docker exec career-ops-server-postgres-1 psql -U careerops -d careerops -c "
select id, titles, locations, remote_policy from search_profiles
where user_id = 'da160953-9947-4304-a8f7-5687cabeaa57' and is_active = true;"
```
Confirm the `ingegnere ambientale` / Milano profile is still there and active (from this session's
earlier investigation). Then sign in as Daniele (or, if his password isn't available in this
environment, query `findCandidateJobs` directly against real Postgres):

```bash
cd /workspaces/career-ops/server
node --input-type=module -e "
import { findCandidateJobs } from './src/modules/pipeline/candidates.mjs';
const candidates = await findCandidateJobs('da160953-9947-4304-a8f7-5687cabeaa57');
console.log('candidatesFound:', candidates.length);
console.log(candidates.slice(0, 5).map(c => ({ company: c.company, title: c.title, location: c.location })));
process.exit(0);
"
```

Expected, and report honestly either way (per the spec's explicit "known limitation" — this may
still be a small number or zero, given Greenhouse/Lever/Ashby/Workday's real skew toward US/global
tech, evidenced earlier by WSP Italy/Stantec/Webuild all sitting on unsupported ATS platforms):
- If `candidatesFound > 0`: record which real companies/titles matched — this is the concrete
  evidence the mechanism delivered something, however small.
- If `candidatesFound` is still `0` or very small: this is the **expected, predicted outcome** per
  the spec's "Known limitation" section, not a bug in this implementation. Report it exactly that
  way — and point back to the deferred curated-company-list alternative in the spec as the next real
  step for this specific field, rather than treating a low/zero result as something to silently
  paper over or re-debug.

- [ ] **Step 4: Confirm per-provider throttling behaved (no host got hammered)**

Nothing to assert programmatically here beyond Task 1–2's existing throttling code review — this
step is an observational check: review `companiesFailed`/`errors` from Step 1's summary for any
error message suggesting rate-limiting (`429`, `"too many requests"`, connection resets clustered on
one provider). A small, spread-out `companiesFailed` count (dead/defunct boards, matching
`scan-ats-full.mjs`'s own documented "expected noise") is fine; a large cluster of `429`s on one
provider would mean `PER_PROVIDER_CONCURRENCY=3` isn't conservative enough and should be lowered —
report either outcome, don't assume success without checking.

- [ ] **Step 5: Write the outcome back into the project's own history, matching its established practice**

This project's docs consistently record what verification actually found, including honest
under-delivery — not just "it works." Append a short, factual note (2-4 sentences, matching this
project's own voice) to `server/README.md`'s future `modules/scan` section (or wherever a
`run-scan-ats-full.mjs` heading gets added — follow the existing doc pattern for `modules/scan`/
`run-scan.mjs` above it in the same file) stating: whether Daniele's real account got real
candidates, the actual `jobsUpserted` count from the first real run, and a pointer to the design
spec's "Known limitation" section for context. Do not skip this step even if the result was
disappointing — an honest "returned 0 for this specific field, as predicted" is exactly the kind of
entry this project's own history is full of.

- [ ] **Step 6: Commit the doc update**

```bash
cd /workspaces/career-ops
git add server/README.md
git commit -m "$(cat <<'EOF'
Document the reverse-ATS scan's first real end-to-end run

Records the actual outcome (candidate count for Daniele's real
ingegnere-ambientale/Milano profile, jobsUpserted from the first full run)
rather than assuming the mechanism worked — see the design spec's
"Known limitation" section for why a low/zero result there would be
expected, not a bug.

Co-Authored-By: Claude Sonnet 5 <noreply@anthropic.com>
EOF
)"
```

---

## Self-Review

**Spec coverage:**
- Architecture (new module reusing existing pieces, not copied) → Task 1 + Task 2.
- Data flow (walk → recency filter only, no title/location filter → upsert) → Task 2.
- Scheduling & config (new cron job, new env vars) → Task 3 + Task 4.
- Rate-limiting & error handling (per-provider throttling, per-company isolation) → Task 2 (built),
  Task 6 Step 4 (observed live).
- Testing & verification plan (one provider first, then all four, real candidate check, throttling
  check, honest reporting of the known limitation) → Task 2 (one provider) + Task 6 (full pass +
  the actual candidate-count proof + honest write-up).
- "Not per-user, shared/global" decision → Task 4 (scheduler is global, not per-user — no `userId`
  in the job data, unlike `user-evaluate`).

**Placeholder scan:** no "TBD"/"handle edge cases"/"similar to Task N" — every step has real code
or a real command with an expected result to check.

**Type/name consistency:** `runReverseAtsScan` (Task 2's export) is imported with that exact name in
Task 4 (`processor.mjs`) and Task 5 (`routes.mjs`). `SOURCES`/`loadCompanyList` (Task 1's exports) are
imported with those exact names in Task 2. `normalizeListing(raw, entry, providerId)` (exported from
`run-scan.mjs` in Task 2 Step 1, pre-flight fix — was a local unexported function, now reused instead
of redefined) is called with all three arguments at its one call site in Task 2 Step 2, matching the
exported signature exactly (the earlier draft's two-argument redefinition was caught and fixed before
dispatch, not left for the reviewer to find). `config.pipeline.reverseAtsScanCron`/`reverseAtsScanSinceDays`
(Task 3's additions) are read with those exact names in Task 2 (`sinceDays` default) and Task 4
(scheduler pattern). `REVERSE_ATS_SCAN_SCHEDULER_ID`/`upsertReverseAtsScanScheduler` (Task 4) match
the existing `GLOBAL_SCAN_SCHEDULER_ID`/`upsertGlobalScanScheduler` naming convention exactly.
