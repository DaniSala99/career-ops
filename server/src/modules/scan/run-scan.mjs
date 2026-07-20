import { fingerprintText } from '../../../../fingerprint-core.mjs';
import { loadTrackedCompanies } from './portals-source.mjs';
import { getProviders, fetchEntryJobs } from './providers.mjs';
import { upsertJob } from './jobs-repo.mjs';

const CONCURRENCY = 5; // gentler default than scan.mjs's 10 — this hits the same
// public ATS APIs, and until a shared cross-user rate limiter exists (ROADMAP-APP.md
// Fase 2.2 "cortesia") a lower default reduces the chance of tripping a provider's
// rate limit while multiple users' scans could eventually run close together.

function normalizeListing(raw, entry, providerId) {
  return {
    fingerprint: fingerprintText(raw.description || ''),
    provider: providerId,
    company: raw.company || entry.name,
    title: raw.title,
    location: raw.location || null,
    remote: typeof raw.remote === 'boolean' ? raw.remote : null,
    url: raw.url,
    descriptionRaw: raw.description || null,
    postedAt: raw.postedAt ? new Date(raw.postedAt) : null,
  };
}

async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/**
 * Run one scan pass over the shared tracked-companies list (see
 * portals-source.mjs) and upsert every listing into the `jobs` table.
 * No per-user filtering here — filter.mjs applies search_profiles matching
 * downstream, when jobs are surfaced to a specific user (evaluation/swipe
 * queue), not at scan time, since jobs is a global table (DECISIONS.md D1).
 *
 * @returns {Promise<{entriesScanned: number, entriesFailed: number, jobsFound: number,
 *   jobsUpserted: number, errors: Array<{entry: string, error: string}>}>}
 */
export async function runScan() {
  const entries = loadTrackedCompanies();
  const providers = await getProviders();

  const perEntryResults = await mapWithConcurrency(entries, CONCURRENCY, (entry) =>
    fetchEntryJobs(entry, providers),
  );

  const summary = {
    entriesScanned: entries.length,
    entriesFailed: 0,
    jobsFound: 0,
    jobsUpserted: 0,
    errors: [],
  };

  for (const result of perEntryResults) {
    if (result.error) {
      summary.entriesFailed += 1;
      summary.errors.push({ entry: result.entry.name, error: result.error });
      continue;
    }
    summary.jobsFound += result.jobs.length;
    const providerId = result.providerId || 'unknown';
    for (const raw of result.jobs) {
      if (!raw.url || !raw.title) continue; // skip malformed listings defensively
      const normalized = normalizeListing(raw, result.entry, providerId);
      await upsertJob(normalized);
      summary.jobsUpserted += 1;
    }
  }

  return summary;
}
