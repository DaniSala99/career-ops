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
