import { fingerprintText } from '../../../../fingerprint-core.mjs';
import { loadTrackedCompanies } from './portals-source.mjs';
import { getProviders, fetchEntryJobs, resolveProviderId } from './providers.mjs';
import { upsertJob } from './jobs-repo.mjs';

// Per-PROVIDER concurrency, not a single global cap (roadmap Fase 2.2's
// "cortesia" gap, previously just a flat CONCURRENCY=5 across every entry
// regardless of target). Most entries under the same provider id hit the
// SAME shared ATS host — every Greenhouse-hosted company's board lives on
// api.greenhouse.io/boards-api.greenhouse.io, every Lever company on
// api.lever.co, etc. — so a flat global cap of 5 could still put 5
// concurrent requests on ONE host if a scan happened to draw 5 Greenhouse
// entries in a row, while doing nothing to slow down a shared host once
// multiple users' scans start overlapping. Bucketing by provider id (a
// synchronous, no-network resolveProviderId() call) is a pragmatic proxy for
// "which host" without parsing/duplicating each provider's own URL-building
// logic (providers/ is reused as-is per DECISIONS.md D3, not modified here)
// — different providers' buckets run fully in parallel (different hosts),
// each bucket internally capped at PER_PROVIDER_CONCURRENCY.
const PER_PROVIDER_CONCURRENCY = 3;

// Exported so run-scan-ats-full.mjs (the reverse-ATS discovery walk) can
// produce jobs in the exact same shape without redefining this mapping —
// both scan mechanisms write into the same `jobs` table and must agree on
// how a provider's raw listing becomes a row.
export function normalizeListing(raw, entry, providerId) {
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

// Exported so run-scan-ats-full.mjs (the reverse-ATS discovery walk) can
// reuse the same worker-pool algorithm instead of redefining a near-duplicate
// — same reasoning as normalizeListing's export above.
export async function mapWithConcurrency(items, limit, fn) {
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

  // Bucket by provider id first (no network call — see PER_PROVIDER_CONCURRENCY's
  // comment above), then fetch each bucket with its own concurrency limit.
  // Buckets themselves run in parallel (different hosts); only entries
  // sharing a host are throttled against each other.
  const buckets = new Map();
  for (const entry of entries) {
    const providerId = resolveProviderId(entry, providers);
    if (!buckets.has(providerId)) buckets.set(providerId, []);
    buckets.get(providerId).push(entry);
  }

  const bucketResults = await Promise.all(
    [...buckets.values()].map((bucketEntries) =>
      mapWithConcurrency(bucketEntries, PER_PROVIDER_CONCURRENCY, (entry) => fetchEntryJobs(entry, providers)),
    ),
  );
  const perEntryResults = bucketResults.flat();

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
