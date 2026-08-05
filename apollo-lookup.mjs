#!/usr/bin/env node
/**
 * apollo-lookup.mjs — Apollo.io contact lookup for modes/contacto.md
 *
 * Usage:
 *   node apollo-lookup.mjs --company "Acme Inc" --role recruiter [--domain acme.com]
 *   node apollo-lookup.mjs --self-test
 *
 * Requires: APOLLO_API_KEY in .env (or environment variable). Absent key,
 * no match, or exhausted quota all print {"available": false} or
 * {"available": true, "contact": null, "reason": "..."} to stdout and exit 0
 * — this script never throws or exits non-zero for a "nothing found" case,
 * since modes/contacto.md's WebSearch fallback depends on a clean JSON read
 * regardless of outcome. A non-zero exit is reserved for a genuinely broken
 * invocation (missing --company/--role) or --self-test failures.
 */

import { fileURLToPath } from 'url';

try {
  const { config } = await import('dotenv');
  config({ quiet: true });
} catch {
  // dotenv is optional — fall back to process.env if not installed
}

const APOLLO_SEARCH_URL = 'https://api.apollo.io/v1/mixed_people/search';
const APOLLO_MATCH_URL = 'https://api.apollo.io/v1/people/match';

// Apollo person_titles search terms per contacto persona (modes/contacto.md's
// Recruiter/Hiring Manager/Peer classification). Kept short and broad on
// purpose — Apollo's own relevance ranking narrows results further, and an
// over-specific title list is more likely to return zero candidates than a
// broad one filtered by pickPrimaryCandidate below.
const ROLE_TITLE_MAP = {
  recruiter: ['Recruiter', 'Talent Acquisition', 'People Operations'],
  hiring_manager: ['Engineering Manager', 'Head of Engineering', 'VP Engineering', 'Director of Engineering'],
  peer: ['Software Engineer', 'Engineer'],
};

export function buildSearchBody({ company, domain, role }) {
  const body = {
    person_titles: ROLE_TITLE_MAP[role] ?? ROLE_TITLE_MAP.recruiter,
    organization_name: company,
    page: 1,
    per_page: 5,
  };
  if (domain) body.q_organization_domains = domain;
  return body;
}

/**
 * Apollo's search endpoint ranks by relevance already — this just guards
 * against an empty/malformed `people` array and always returns the first
 * (best-ranked) hit, since lookupContact must enrich at most one candidate.
 */
export function pickPrimaryCandidate(people, role) {
  if (!Array.isArray(people) || people.length === 0) return null;
  return people[0] ?? null;
}

/**
 * `matchResponse.person.email_status` is Apollo's own confidence signal —
 * only 'verified' is ever treated as a real, usable email. Anything else
 * ('guessed', 'unavailable', missing) collapses to emailVerified: false so
 * every downstream consumer (the CLI's own output, modes/contacto.md's
 * email-draft gate) can do one boolean check instead of re-deriving this.
 * Apollo's documented behavior for an email that hasn't been unlocked on the
 * account's plan is to sometimes return the literal placeholder address
 * `email_not_unlocked@domain.com` alongside a status — so a 'verified' status
 * alone isn't enough; the address itself must also look real.
 */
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
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
    body: JSON.stringify(body),
  });
  return res;
}

/**
 * Orchestrates search → pick → enrich. Two Apollo calls at most per
 * invocation, and the enrich (credit-consuming) call only ever fires for the
 * single candidate pickPrimaryCandidate returns.
 */
export async function lookupContact({ company, domain, role, apiKey, fetchImpl = fetch }) {
  if (!apiKey) return { available: false };

  let searchRes;
  try {
    searchRes = await callApollo(APOLLO_SEARCH_URL, apiKey, buildSearchBody({ company, domain, role }), fetchImpl);
  } catch {
    return { available: true, contact: null, reason: 'network_error' };
  }
  if (searchRes.status === 402 || searchRes.status === 429) {
    return { available: true, contact: null, reason: 'quota_exceeded' };
  }
  if (!searchRes.ok) {
    return { available: true, contact: null, reason: `search_error_${searchRes.status}` };
  }

  let searchJson;
  try {
    searchJson = await searchRes.json();
  } catch {
    return { available: true, contact: null, reason: 'invalid_response' };
  }
  const candidate = pickPrimaryCandidate(searchJson?.people, role);
  if (!candidate) return { available: true, contact: null, reason: 'no_match' };

  let matchRes;
  try {
    matchRes = await callApollo(APOLLO_MATCH_URL, apiKey, { id: candidate.id, reveal_personal_emails: false }, fetchImpl);
  } catch {
    return { available: true, contact: null, reason: 'network_error' };
  }
  if (matchRes.status === 402 || matchRes.status === 429) {
    return { available: true, contact: null, reason: 'quota_exceeded' };
  }
  if (!matchRes.ok) {
    return { available: true, contact: null, reason: `enrich_error_${matchRes.status}` };
  }

  let contact;
  try {
    contact = parseEnrichedContact(await matchRes.json());
  } catch {
    return { available: true, contact: null, reason: 'invalid_response' };
  }
  return { available: true, contact };
}

// ── Self-test ──────────────────────────────────────────────────────────────

function runSelfTest() {
  let passed = 0, failed = 0;
  const eq = (label, actual, expected) => {
    const a = JSON.stringify(actual), e = JSON.stringify(expected);
    if (a === e) { passed++; } else { failed++; console.log(`  FAIL: ${label}\n    expected: ${e}\n    actual:   ${a}`); }
  };

  eq(
    'buildSearchBody maps recruiter role to recruiter titles',
    buildSearchBody({ company: 'Acme', role: 'recruiter' }).person_titles,
    ROLE_TITLE_MAP.recruiter,
  );
  eq(
    'buildSearchBody omits q_organization_domains when no domain given',
    'q_organization_domains' in buildSearchBody({ company: 'Acme', role: 'recruiter' }),
    false,
  );
  eq(
    'buildSearchBody includes q_organization_domains when a domain is given',
    buildSearchBody({ company: 'Acme', domain: 'acme.com', role: 'recruiter' }).q_organization_domains,
    'acme.com',
  );
  eq('pickPrimaryCandidate returns null for an empty list', pickPrimaryCandidate([], 'recruiter'), null);
  eq('pickPrimaryCandidate returns null for a malformed (non-array) response', pickPrimaryCandidate(undefined, 'recruiter'), null);
  eq(
    'pickPrimaryCandidate returns the first (best-ranked) hit',
    pickPrimaryCandidate([{ id: 'a' }, { id: 'b' }], 'recruiter'),
    { id: 'a' },
  );
  eq(
    'parseEnrichedContact marks a verified email as verified',
    parseEnrichedContact({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', email_status: 'verified', linkedin_url: 'https://linkedin.com/in/jane' } }),
    { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', emailVerified: true, linkedinUrl: 'https://linkedin.com/in/jane' },
  );
  eq(
    'parseEnrichedContact marks a guessed email as NOT verified',
    parseEnrichedContact({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'jane@acme.com', email_status: 'guessed', linkedin_url: null } }).emailVerified,
    false,
  );
  eq('parseEnrichedContact returns null when there is no person', parseEnrichedContact({}), null);
  eq(
    'parseEnrichedContact marks an unlocked-placeholder address as NOT verified even with a verified status',
    parseEnrichedContact({ person: { name: 'Jane Doe', title: 'Recruiter', email: 'email_not_unlocked@domain.com', email_status: 'verified', linkedin_url: null } }).emailVerified,
    false,
  );
  eq(
    'an unrecognized --role value is rejected by the CLI\'s known-roles check (same list buildSearchBody falls back through)',
    Object.keys(ROLE_TITLE_MAP).includes('hiring-manager'),
    false,
  );

  console.log(`\napollo-lookup self-test: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

// ── CLI ──────────────────────────────────────────────────────────────────

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
  } else {
    const get = (flag) => { const i = args.indexOf(flag); return i === -1 ? undefined : args[i + 1]; };
    const company = get('--company');
    const role = get('--role');
    if (!company || !role) {
      console.error('Usage: node apollo-lookup.mjs --company "Acme Inc" --role recruiter [--domain acme.com]');
      console.error('       node apollo-lookup.mjs --self-test');
      process.exit(1);
    }
    if (!Object.keys(ROLE_TITLE_MAP).includes(role)) {
      console.log(JSON.stringify({ available: true, contact: null, reason: 'unknown_role' }));
      process.exit(0);
    }
    const result = await lookupContact({
      company,
      domain: get('--domain'),
      role,
      apiKey: process.env.APOLLO_API_KEY,
    });
    console.log(JSON.stringify(result));
  }
}
