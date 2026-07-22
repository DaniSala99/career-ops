import { and, desc, eq, isNotNull } from 'drizzle-orm';
import { db } from '../../db/client.mjs';
import { swipes, jobs, searchProfiles } from '../../db/schema.mjs';

// How many recent reasoned discards to look at, and how concentrated a
// single reason has to be before it's worth surfacing — deliberately
// conservative (roadmap Fase 4.3: "dopo K scarti con motivo simile"), so a
// user isn't nagged after two coincidental discards.
const SAMPLE_SIZE = 20;
const MIN_REASONED_DISCARDS = 3;
const MIN_SHARE = 0.5;
const MIN_COMPANY_REPEATS = 2;

const REASON_COPY = {
  location: (count) => ({
    message: `Hai scartato ${count} offerte per la località. Vuoi impostare "solo remoto" nel tuo profilo di ricerca attivo?`,
    action: { field: 'remotePolicy', value: 'remote' },
  }),
  salary: (count) => ({
    message: `Hai scartato ${count} offerte per lo stipendio sotto le tue aspettative. Rivedi la soglia minima nelle Impostazioni?`,
    action: null, // no single numeric suggestion to auto-apply — points the user at the field to review
  }),
  seniority: (count) => ({
    message: `Hai scartato ${count} offerte per il livello di seniority. Vuoi rivedere i titoli target nel tuo profilo di ricerca?`,
    action: null,
  }),
  other: (count) => ({
    message: `Hai scartato ${count} offerte di recente con lo stesso motivo. Vuoi rivedere i tuoi criteri di ricerca nelle Impostazioni?`,
    action: null,
  }),
};

/**
 * The feedback-loop signal for the Swipe screen (roadmap Fase 4.3): looks at
 * the user's most recent reasoned left-swipes and, only once one reason is
 * both frequent (>= MIN_REASONED_DISCARDS) and dominant (>= MIN_SHARE of the
 * sample), returns a single suggestion to surface as a banner. Never touches
 * ranking weights or search_profiles itself — this only proposes an edit;
 * the user applies it explicitly (PATCH /search-profiles/:id from the client).
 *
 * 'company' is handled separately from the generic reasons: it only makes
 * sense if the SAME company recurs, not just the same reason category, so a
 * company-specific suggestion needs >= MIN_COMPANY_REPEATS discards of one
 * company rather than the share-of-sample rule the other reasons use.
 */
export async function getDiscardInsights(userId) {
  const recent = await db
    .select({ reason: swipes.reason, company: jobs.company })
    .from(swipes)
    .innerJoin(jobs, eq(swipes.jobId, jobs.id))
    .where(and(eq(swipes.userId, userId), eq(swipes.direction, 'left'), isNotNull(swipes.reason)))
    .orderBy(desc(swipes.createdAt))
    .limit(SAMPLE_SIZE);

  if (recent.length < MIN_REASONED_DISCARDS) return { hasSuggestion: false };

  const companyCounts = new Map();
  const reasonCounts = new Map();
  for (const { reason, company } of recent) {
    reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1);
    if (reason === 'company') companyCounts.set(company, (companyCounts.get(company) ?? 0) + 1);
  }

  // Real bug caught live (Playwright): without this, a suggestion the user
  // already applied via "Applica" kept reappearing on every reload — the
  // swipe history that produced it doesn't disappear just because the user
  // acted on it. Checking the current active profile for whether the
  // suggested change is already in place is what actually retires it.
  const [activeProfile] = await db
    .select()
    .from(searchProfiles)
    .where(and(eq(searchProfiles.userId, userId), eq(searchProfiles.isActive, true)))
    .orderBy(desc(searchProfiles.createdAt))
    .limit(1);

  const topCompany = [...companyCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (topCompany && topCompany[1] >= MIN_COMPANY_REPEATS) {
    const [company, count] = topCompany;
    const alreadyBlacklisted = activeProfile?.companyBlacklist?.includes(company) ?? false;
    if (!alreadyBlacklisted) {
      return {
        hasSuggestion: true,
        reason: 'company',
        count,
        total: recent.length,
        company,
        message: `Hai scartato ${count} offerte di ${company}. Vuoi aggiungerla alla blacklist del tuo profilo di ricerca?`,
        action: { field: 'companyBlacklist', addValue: company },
      };
    }
  }

  const [topReason, topCount] = [...reasonCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? [null, 0];
  if (!topReason || topCount / recent.length < MIN_SHARE) return { hasSuggestion: false };
  if (topReason === 'location' && activeProfile?.remotePolicy === 'remote') return { hasSuggestion: false };

  const copy = (REASON_COPY[topReason] ?? REASON_COPY.other)(topCount);
  return { hasSuggestion: true, reason: topReason, count: topCount, total: recent.length, ...copy };
}
