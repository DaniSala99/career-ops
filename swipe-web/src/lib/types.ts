// Mirrors server/src/db/schema.mjs field-for-field for the subset this app
// reads/writes. Kept hand-written rather than generated: the server has no
// OpenAPI/schema-export step yet, and duplicating a handful of shapes is
// cheaper than building one for a single consumer.

export interface Job {
  id: string;
  company: string;
  title: string;
  location: string | null;
  remote: boolean | null;
  url: string;
  descriptionRaw: string | null;
  isLive: boolean;
  legitimacyTier: string | null;
}

export interface Evaluation {
  id: string;
  userId: string;
  jobId: string;
  score: string; // numeric column, comes through as a string (see evaluations-repo.mjs)
  scoreBreakdown: unknown;
  reportMarkdown: string | null;
  model: string | null;
  tier: 'economy' | 'standard' | 'premium';
  costUsd: string | null;
  createdAt: string;
}

export interface EvaluationEntry {
  evaluation: Evaluation;
  job: Job;
}

export type SwipeDirection = 'left' | 'right' | 'up' | 'save';

export type ApplicationStatus =
  | 'evaluated' | 'applied' | 'responded' | 'interview'
  | 'offer' | 'rejected' | 'discarded' | 'skip' | 'hired';

export interface Application {
  id: string;
  userId: string;
  jobId: string;
  evaluationId: string | null;
  status: ApplicationStatus;
  appliedAt: string | null;
  via: string | null;
  notes: string | null;
  createdAt: string;
  updatedAt: string;
}

// Mirrors server/src/modules/applications/repo.mjs's applyAnalysisProjection
// (Fase 5) — the light verdict-only projection, not the full formInventory
// (that stays behind GET /apply-analysis/:jobId's own detail view). null
// until a right/up swipe triggers the classifier (server-side, fire-and-forget
// — see server/README.md's modules/swipes section), and for a moment after
// that while the Playwright inspection is still running in the background.
// 'email' added in D11.4 (server/DECISIONS.md): the only apply path found was
// a mailto: link or an email address named in the JD itself.
export interface ApplyAnalysisVerdict {
  mode: 'auto' | 'assisted' | 'manual' | 'email';
  atsVendor: string | null;
  hasCaptcha: boolean;
  requiresLogin: boolean;
}

// Mirrors server/src/modules/applications/repo.mjs's contactProjection.
// null until the explicit "Trova contatto" button has run for this
// application (see server/README.md's modules/contacts section).
export interface ContactLookup {
  name: string | null;
  title: string | null;
  email: string | null;
  emailVerified: boolean;
  linkedinUrl: string | null;
  draftLinkedinMessage: string | null;
  draftEmailSubject: string | null;
  draftEmailBody: string | null;
}

export interface ApplicationEntry {
  application: Application;
  job: Job;
  applyAnalysis: ApplyAnalysisVerdict | null;
  contact: ContactLookup | null;
}

export interface SessionUser {
  id: string;
  email: string;
  name: string;
}

// Mirrors server/src/modules/settings — the pipeline/digest prefs slice of
// `users` (not account identity, which stays on better-auth's own surface).
// llmProvider added D11.2/D13 (server/DECISIONS.md) — which LLM this user's
// evaluate/tailor/chat calls actually use.
export type LlmProvider = 'anthropic_hosted' | 'anthropic' | 'gemini' | 'openai_compatible';

export interface UserSettings {
  id: string;
  email: string;
  name: string;
  timezone: string;
  spendTier: 'economy' | 'standard' | 'premium';
  digestHour: number;
  digestEnabled: boolean;
  llmProvider: LlmProvider;
}

// Mirrors server/src/modules/search-profiles/validation.mjs.
export interface SearchProfile {
  id: string;
  userId: string;
  titles: string[];
  titleAliases: string[];
  locations: string[];
  remotePolicy: string;
  salaryMin: string | null;
  salaryCurrency: string;
  companyBlacklist: string[];
  dealBreakers: string[];
  archetype: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

// The create/update request shape — salaryMin goes in as a number (the
// server's zod schema requires z.number()) but comes back out as a string
// (Postgres numeric columns serialize as strings via drizzle-orm, same as
// evaluations.score) — see SearchProfile above. Two shapes on purpose.
export interface SearchProfileInput {
  titles?: string[];
  titleAliases?: string[];
  locations?: string[];
  remotePolicy?: string;
  salaryMin?: number | null;
  salaryCurrency?: string;
  companyBlacklist?: string[];
  dealBreakers?: string[];
  archetype?: string | null;
  isActive?: boolean;
}

// Mirrors server/src/modules/swipes/insights.mjs's return shape.
export interface DiscardInsight {
  hasSuggestion: boolean;
  reason?: string;
  count?: number;
  total?: number;
  company?: string;
  message?: string;
  action?: { field: string; value?: string; addValue?: string } | null;
}

// Mirrors server/src/modules/analytics/repo.mjs's getAnalyticsSummary shape.
export interface AnalyticsSummary {
  applications: { byStatus: Partial<Record<ApplicationStatus, number>>; total: number };
  swipes: { byDirection: Partial<Record<SwipeDirection, number>>; total: number };
  evaluations: {
    total: number;
    avgScore: number | null;
    byTier: Partial<Record<'economy' | 'standard' | 'premium', { count: number; totalCostUsd: number }>>;
  };
}
