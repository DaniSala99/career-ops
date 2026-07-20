import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProviders, resolveProvider } from '../../../../providers/_registry.mjs';
import { makeHttpCtx } from '../../../../providers/_http.mjs';

// Root project's providers/ directory (Greenhouse, Ashby, Lever, Workday, ...).
// See ROADMAP-APP.md Fase 1.3 — these are reused as-is, not duplicated.
const PROVIDERS_DIR = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../../../providers',
);

let providersPromise;

/** Loads providers/*.mjs once and caches the id→provider Map for the process lifetime. */
export function getProviders() {
  providersPromise ??= loadProviders(PROVIDERS_DIR);
  return providersPromise;
}

/**
 * Fetch raw listings for one portals.yml-shaped entry via its resolved provider.
 * @param {object} entry - {name, careers_url, api?, provider?}
 * @param {Map<string, object>} providers - from getProviders()
 * @returns {Promise<{entry: object, jobs: Array<object>} | {entry: object, error: string}>}
 */
export async function fetchEntryJobs(entry, providers) {
  const resolved = resolveProvider(entry, providers);
  if (!resolved) {
    return { entry, error: `no provider resolved for "${entry.name}"` };
  }
  if (resolved.error) {
    return { entry, error: resolved.error };
  }
  try {
    const jobs = await resolved.provider.fetch(entry, makeHttpCtx());
    return { entry, jobs, providerId: resolved.provider.id };
  } catch (err) {
    return { entry, error: err.message };
  }
}
