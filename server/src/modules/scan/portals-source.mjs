import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../');
const USER_PORTALS_PATH = path.join(ROOT, 'portals.yml');
const TEMPLATE_PORTALS_PATH = path.join(ROOT, 'templates', 'portals.example.yml');

/**
 * Company list to scan. For this Fase 1 scaffold the curated company list
 * (portals.yml `tracked_companies`) is treated as SHARED infrastructure, not
 * per-user data — every user's scan hits the same set of companies; only the
 * title/location/blacklist filter (search_profiles, see filter.mjs) is
 * per-user. See DECISIONS.md D1 and ROADMAP-APP.md §1.1: this is a documented
 * MVP simplification, not the final multi-tenant shape. A future iteration
 * may let users add/remove companies from a shared or personal list.
 *
 * Falls back to templates/portals.example.yml (same behavior as doctor.mjs's
 * onboarding check) when the user hasn't created their own portals.yml yet.
 *
 * @returns {Array<{name: string, careers_url?: string, api?: string, provider?: string, enabled?: boolean}>}
 */
export function loadTrackedCompanies() {
  const source = existsSync(USER_PORTALS_PATH) ? USER_PORTALS_PATH : TEMPLATE_PORTALS_PATH;
  const parsed = yaml.load(readFileSync(source, 'utf8'));
  const entries = Array.isArray(parsed?.tracked_companies) ? parsed.tracked_companies : [];
  return entries.filter((e) => e && e.enabled !== false);
}
