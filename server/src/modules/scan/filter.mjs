// Per-user filter over a normalized job — the search_profiles-driven equivalent
// of scan.mjs's title_filter/location_filter, kept deliberately simple for the
// Fase 1 scaffold (plain case-insensitive substring matching, no keyword
// compilation/word-boundary rules yet — see scan.mjs's compileKeyword for the
// richer version to graduate to later if false-positive rate warrants it).

function includesAny(haystack, needles) {
  if (!Array.isArray(needles) || needles.length === 0) return true; // empty filter = match all
  const lower = String(haystack || '').toLowerCase();
  return needles.some((n) => typeof n === 'string' && lower.includes(n.toLowerCase()));
}

/**
 * @param {{title: string, company: string, location?: string}} job
 * @param {{titles?: string[], locations?: string[], companyBlacklist?: string[]}} searchProfile
 * @returns {boolean}
 */
export function jobMatchesSearchProfile(job, searchProfile) {
  const { titles = [], locations = [], companyBlacklist = [] } = searchProfile || {};

  if (companyBlacklist.some((c) => String(c).toLowerCase() === String(job.company).toLowerCase())) {
    return false;
  }
  if (!includesAny(job.title, titles)) return false;
  // No location filter, or the job has no location string → don't penalize missing data
  // (mirrors scan.mjs's location_filter "empty/missing → pass" rule).
  if (job.location && !includesAny(job.location, locations)) return false;

  return true;
}
