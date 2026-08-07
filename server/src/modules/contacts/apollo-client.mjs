/**
 * Apollo.io HTTP client for the server's Apollo BYOK contact-discovery
 * feature (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
 * A separate implementation from the CLI's apollo-lookup.mjs by design (no
 * shared package between CLI and server) — but the same conceptual two
 * calls: People Search, then Email Enrichment for the single chosen
 * candidate only. Unlike the CLI (which searches recruiter/hiring-manager/
 * peer), the server only ever searches for one primary recruiter contact —
 * the "Trova contatto" button finds one contact, not a multi-persona sweep.
 */

const APOLLO_SEARCH_URL = 'https://api.apollo.io/v1/mixed_people/search';
const APOLLO_MATCH_URL = 'https://api.apollo.io/v1/people/match';

const RECRUITER_TITLES = ['Recruiter', 'Talent Acquisition', 'People Operations'];

export function buildSearchBody({ company, domain }) {
  const body = { person_titles: RECRUITER_TITLES, organization_name: company, page: 1, per_page: 5 };
  if (domain) body.q_organization_domains = domain;
  return body;
}

export function pickPrimaryCandidate(people) {
  if (!Array.isArray(people) || people.length === 0) return null;
  return people[0] ?? null;
}

/** Only Apollo's own 'verified' status is ever treated as a usable email — see apollo-lookup.mjs's identical rule on the CLI side. */
export function parseEnrichedContact(matchResponse) {
  const person = matchResponse?.person;
  if (!person) return null;
  return {
    name: person.name ?? null,
    title: person.title ?? null,
    email: person.email ?? null,
    emailVerified: person.email_status === 'verified' && !!person.email && !person.email.startsWith('email_not_unlocked'),
    linkedinUrl: person.linkedin_url ?? null,
  };
}

async function callApollo(url, apiKey, body, fetchImpl) {
  return fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify(body),
  });
}

/**
 * Reads and logs a non-ok Apollo response's real body (previously discarded
 * entirely -- a caller only ever saw a bare "search_error_403", with no way
 * to tell "invalid key" apart from "this endpoint isn't on your plan"
 * without re-deriving it by hand against the live API). Apollo's own error
 * payload is `{error, error_code}` on the errors actually observed live
 * (e.g. `error_code: "API_INACCESSIBLE"` for a Free-plan key hitting a
 * paid-only endpoint -- confirmed 2026-08-07 against a real key). Falls back
 * to `null` fields, never throws -- reading the body is a diagnostics
 * nice-to-have, not allowed to break the caller's own error handling.
 *
 * @param {Response} res
 * @returns {Promise<{errorCode: string|null, message: string|null}>}
 */
async function readApolloError(res, label) {
  let text = '';
  try {
    text = await res.text();
  } catch {
    return { errorCode: null, message: null };
  }
  let errorCode = null;
  let message = null;
  try {
    const parsed = JSON.parse(text);
    errorCode = parsed?.error_code ?? null;
    message = parsed?.error ?? null;
  } catch {
    // non-JSON body -- fall through with errorCode/message left null
  }
  console.error(`[contacts] Apollo ${label} returned ${res.status}`, { errorCode, message, rawBody: text.slice(0, 500) });
  return { errorCode, message };
}

/**
 * Orchestrates search → pick → enrich, at most two Apollo calls, the
 * credit-consuming enrich call only for the single picked candidate. Never
 * throws for a "nothing found" outcome — always {contact: null, reason}.
 */
export async function lookupContact({ company, domain, apiKey, fetchImpl = fetch }) {
  let searchRes;
  try {
    searchRes = await callApollo(APOLLO_SEARCH_URL, apiKey, buildSearchBody({ company, domain }), fetchImpl);
  } catch {
    return { contact: null, reason: 'network_error' };
  }
  if (searchRes.status === 402 || searchRes.status === 429) return { contact: null, reason: 'quota_exceeded' };
  if (!searchRes.ok) {
    const { errorCode } = await readApolloError(searchRes, 'search');
    if (errorCode === 'API_INACCESSIBLE') return { contact: null, reason: 'plan_restricted' };
    return { contact: null, reason: `search_error_${searchRes.status}` };
  }

  let searchJson;
  try {
    searchJson = await searchRes.json();
  } catch {
    return { contact: null, reason: 'invalid_response' };
  }
  const candidate = pickPrimaryCandidate(searchJson?.people);
  if (!candidate) return { contact: null, reason: 'no_match' };

  let matchRes;
  try {
    matchRes = await callApollo(APOLLO_MATCH_URL, apiKey, { id: candidate.id, reveal_personal_emails: false }, fetchImpl);
  } catch {
    return { contact: null, reason: 'network_error' };
  }
  if (matchRes.status === 402 || matchRes.status === 429) return { contact: null, reason: 'quota_exceeded' };
  if (!matchRes.ok) {
    const { errorCode } = await readApolloError(matchRes, 'enrich');
    if (errorCode === 'API_INACCESSIBLE') return { contact: null, reason: 'plan_restricted' };
    return { contact: null, reason: `enrich_error_${matchRes.status}` };
  }

  let contact;
  try {
    contact = parseEnrichedContact(await matchRes.json());
  } catch {
    return { contact: null, reason: 'invalid_response' };
  }
  return { contact, reason: contact ? undefined : 'no_match' };
}
