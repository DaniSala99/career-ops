import {
  pgTable,
  pgEnum,
  uuid,
  text,
  varchar,
  timestamp,
  numeric,
  integer,
  jsonb,
  boolean,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';
import { relations } from 'drizzle-orm';

// Canonical states — mirrors templates/states.yml one-to-one.
// Keep in sync by hand: states.yml is the upstream source of truth,
// this enum is the DB-level constraint for the multi-user tracker.
export const applicationStatusEnum = pgEnum('application_status', [
  'evaluated',
  'applied',
  'responded',
  'interview',
  'offer',
  'rejected',
  'discarded',
  'skip',
  'hired',
]);

// Mirrors config/profile.yml → spend_tier.
export const spendTierEnum = pgEnum('spend_tier', ['economy', 'standard', 'premium']);

// Fase 5 — classificazione del processo di application. 'email' added in D7.4
// (server/DECISIONS.md): a job whose only apply path is a mailto: link or an
// email address named in the JD itself — distinct from 'manual' (a form that
// exists but needs a human) because the follow-up action is different (draft
// an email, not fill a form) and the roadmap's own vision explicitly asked
// for this as a separate fourth path, not a sub-case of 'manual'.
export const applyModeEnum = pgEnum('apply_mode', ['auto', 'assisted', 'manual', 'email']);

export const swipeDirectionEnum = pgEnum('swipe_direction', ['left', 'right', 'up', 'save']);

// 'pdf' = rendered from a tailored markdown/latex/html document (Fase 6 render
// orchestration); 'pdf_uploaded' = a user-uploaded PDF ingested as-is (Fase
// 6.3, not built yet) — kept distinct so a rendered artifact never gets
// confused with an unparsed upload that has no backing content.
// 'png' = a full-page screenshot of a filled-but-not-submitted application
// form (Fase 7 — modules/apply's prepareApplication), stored so the review
// step doesn't require re-running Playwright to see what was filled.
export const cvFormatEnum = pgEnum('cv_format', ['markdown', 'latex', 'html', 'pdf', 'pdf_uploaded', 'png']);

// Fase 6 chat layer (D9, server/DECISIONS.md) — the model never speaks as
// 'system' in a stored row; the system prompt is rebuilt fresh per call
// (chat/chat-prompt.mjs) from live context (CV, JD, evaluation), not stored
// as conversation history.
export const chatRoleEnum = pgEnum('chat_role', ['user', 'assistant']);

// Multi-LLM (D7.2 confirmed, D10 in server/DECISIONS.md). 'anthropic_hosted'
// (default) is today's D4 funnel using this SERVER's own key — no
// llm_credentials row needed. The other three are bring-your-own-key/endpoint:
// 'anthropic' (user's own Anthropic key, same funnel shape), 'gemini', and
// 'openai_compatible' — which also covers a local Ollama (its HTTP API is
// OpenAI-compatible at /v1, so it's the same client pointed at a different
// baseUrl, not a fourth provider implementation — see D10).
export const llmProviderEnum = pgEnum('llm_provider', ['anthropic_hosted', 'anthropic', 'gemini', 'openai_compatible']);

export const contactSourceEnum = pgEnum('contact_source', ['apollo', 'manual']);

// ── users ────────────────────────────────────────────────────────────────
// Doubles as better-auth's `user` model (see ../auth.mjs) — name/emailVerified/
// image are better-auth's required fields, remapped onto this table via
// `user: { modelName: 'users' }` instead of a parallel identity table, so
// every existing user_id FK (search_profiles, evaluations, swipes, documents,
// applications, email_events) keeps pointing at one canonical row.
export const users = pgTable('users', {
  id: uuid('id').primaryKey().defaultRandom(),
  email: varchar('email', { length: 320 }).notNull(),
  name: text('name').notNull(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  timezone: varchar('timezone', { length: 64 }).notNull().default('UTC'),
  spendTier: spendTierEnum('spend_tier').notNull().default('standard'),
  digestHour: integer('digest_hour').notNull().default(8), // local hour, 0-23
  digestEnabled: boolean('digest_enabled').notNull().default(true),
  // D7.2/D10: which LLM this user's evaluate/tailor/chat calls actually use.
  // 'anthropic_hosted' (default) needs no llm_credentials row — see below.
  llmProvider: llmProviderEnum('llm_provider').notNull().default('anthropic_hosted'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  emailUnique: uniqueIndex('users_email_unique').on(t.email),
}));

// ── applicant_profiles ───────────────────────────────────────────────────
// Fase 7 (modules/apply, one-click-apply prep): the form-filling data
// `users` doesn't carry (phone/LinkedIn/GitHub/portfolio/location/work
// authorization/notice period) plus a user-maintained list of standing
// answers to common application questions. `customAnswers` is deliberately
// never LLM-written — same "never fabricate, never author content" rule as
// D8's document tailoring — the user types these themselves in Settings;
// the form-filler only ever copies a value here into a matching field or
// leaves it blank for manual completion, never invents one.
export const applicantProfiles = pgTable('applicant_profiles', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  phone: varchar('phone', { length: 32 }),
  linkedinUrl: text('linkedin_url'),
  githubUrl: text('github_url'),
  portfolioUrl: text('portfolio_url'),
  location: varchar('location', { length: 128 }),
  workAuthorization: text('work_authorization'), // free text, e.g. "EU citizen, no sponsorship needed"
  noticePeriodDays: integer('notice_period_days'),
  // [{ questionPattern: string, answer: string }] — questionPattern is a
  // case-insensitive substring matched against a form field's label text.
  customAnswers: jsonb('custom_answers').notNull().default([]),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── llm_credentials ──────────────────────────────────────────────────────
// Bring-your-own-key/endpoint storage (D7.2 confirmed, D10 in DECISIONS.md).
// One row per (user, provider) — a user could keep more than one provider's
// credentials saved even though only users.llmProvider is "active" at a
// time, so switching back doesn't require re-entering a key. Never
// 'anthropic_hosted' here (that path uses this SERVER's own key from
// config.mjs, not a per-user row).
export const llmCredentials = pgTable('llm_credentials', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  provider: llmProviderEnum('provider').notNull(),
  // AES-256-GCM ciphertext (modules/llm/crypto.mjs), never the plaintext key.
  // Null for an endpoint that needs no key (e.g. a local Ollama via
  // openai_compatible with no auth configured).
  encryptedApiKey: text('encrypted_api_key'),
  baseUrl: text('base_url'), // openai_compatible only — e.g. a local Ollama's http://host:11434/v1
  economyModel: varchar('economy_model', { length: 128 }), // overrides the provider's built-in default when set
  premiumModel: varchar('premium_model', { length: 128 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userProviderUnique: uniqueIndex('llm_credentials_user_provider_unique').on(t.userId, t.provider),
}));

// ── apollo_credentials ───────────────────────────────────────────────────
// Bring-your-own-key storage for the Apollo.io contact-lookup integration
// (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
// One row per user, no provider column — unlike llm_credentials there is
// only one provider here. Reuses modules/llm/crypto.mjs's encrypt/decrypt
// verbatim (same CREDENTIALS_ENCRYPTION_KEY, no new secret to provision).
export const apolloCredentials = pgTable('apollo_credentials', {
  userId: uuid('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  encryptedApiKey: text('encrypted_api_key').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ── sessions / accounts / verifications (better-auth) ──────────────────────
// Standard better-auth schema (id/userId/token/... field lists per its docs),
// with generateId disabled (see auth.mjs) so ids stay native uuid like every
// other table here, and modelName pluralized to match this file's convention.
export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  token: text('token').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  ipAddress: text('ip_address'),
  userAgent: text('user_agent'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  tokenUnique: uniqueIndex('sessions_token_unique').on(t.token),
  userIdx: index('sessions_user_idx').on(t.userId),
}));

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  accountId: text('account_id').notNull(),
  providerId: text('provider_id').notNull(), // 'credential' for email+password
  accessToken: text('access_token'),
  refreshToken: text('refresh_token'),
  accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
  refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
  scope: text('scope'),
  idToken: text('id_token'),
  password: text('password'), // hashed, only set for the 'credential' provider
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('accounts_user_idx').on(t.userId),
}));

export const verifications = pgTable('verifications', {
  id: uuid('id').primaryKey().defaultRandom(),
  identifier: text('identifier').notNull(),
  value: text('value').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  identifierIdx: index('verifications_identifier_idx').on(t.identifier),
}));

// ── search_profiles ──────────────────────────────────────────────────────
// The per-user equivalent of portals.yml + config/profile.yml + modes/_profile.md.
export const searchProfiles = pgTable('search_profiles', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  titles: jsonb('titles').notNull().default([]), // string[]
  titleAliases: jsonb('title_aliases').notNull().default([]), // string[] from `titles` mode
  locations: jsonb('locations').notNull().default([]), // string[]
  remotePolicy: varchar('remote_policy', { length: 32 }).notNull().default('remote_only'),
  salaryMin: numeric('salary_min'),
  salaryCurrency: varchar('salary_currency', { length: 8 }).default('EUR'),
  companyBlacklist: jsonb('company_blacklist').notNull().default([]), // string[]
  dealBreakers: jsonb('deal_breakers').notNull().default([]), // string[]
  archetype: text('archetype'), // narrative blob, mirrors modes/_profile.md content
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('search_profiles_user_idx').on(t.userId),
}));

// ── jobs ─────────────────────────────────────────────────────────────────
// Global table: the same posting is the same row for every user (D1).
// fingerprint mirrors fingerprint-core.mjs's dedup logic from scan-history.tsv.
export const jobs = pgTable('jobs', {
  id: uuid('id').primaryKey().defaultRandom(),
  fingerprint: varchar('fingerprint', { length: 128 }).notNull(),
  provider: varchar('provider', { length: 64 }).notNull(), // matches providers/*.mjs module name
  company: text('company').notNull(),
  title: text('title').notNull(),
  location: text('location'),
  remote: boolean('remote'),
  url: text('url').notNull(),
  descriptionRaw: text('description_raw'),
  postedAt: timestamp('posted_at', { withTimezone: true }),
  firstSeenAt: timestamp('first_seen_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  isLive: boolean('is_live').notNull().default(true), // check-liveness.mjs result
  livenessCheckedAt: timestamp('liveness_checked_at', { withTimezone: true }),
  legitimacyTier: varchar('legitimacy_tier', { length: 32 }), // Block G verdict
}, (t) => ({
  // Identity/dedup key is the URL, not the fingerprint: fingerprintText()
  // returns '' for any posting whose description is too short to shingle
  // (see fingerprint-core.mjs — "no body, no signal, no false positives"),
  // which most provider list endpoints hit (they return metadata, not the
  // full JD body). A unique index on fingerprint would collide across every
  // such job. fingerprint stays a plain indexed column used only for
  // cross-listing detection (findCrossListings), never as the identity key.
  urlUnique: uniqueIndex('jobs_url_unique').on(t.url),
  fingerprintIdx: index('jobs_fingerprint_idx').on(t.fingerprint),
  companyIdx: index('jobs_company_idx').on(t.company),
}));

// ── evaluations ──────────────────────────────────────────────────────────
// Per-user (score depends on the user's CV). Equivalent of reports/{NNN}-*.md,
// with the "## Machine Summary" YAML block promoted to real columns.
export const evaluations = pgTable('evaluations', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  score: numeric('score', { precision: 2, scale: 1 }), // 1.0–5.0
  scoreBreakdown: jsonb('score_breakdown'), // per-block A-G detail
  reportMarkdown: text('report_markdown'), // rendered report, mirrors reports/*.md
  model: varchar('model', { length: 128 }), // which model produced this pass
  tier: spendTierEnum('tier').notNull().default('economy'),
  costUsd: numeric('cost_usd', { precision: 10, scale: 6 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userJobIdx: uniqueIndex('evaluations_user_job_unique').on(t.userId, t.jobId),
}));

// ── swipes ───────────────────────────────────────────────────────────────
// Every discovery decision — feeds the ranking feedback loop (roadmap Fase 4.3).
export const swipes = pgTable('swipes', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  direction: swipeDirectionEnum('direction').notNull(),
  reason: text('reason'), // optional, occasionally prompted ("too junior? location?")
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userJobIdx: index('swipes_user_job_idx').on(t.userId, t.jobId),
}));

// ── documents ────────────────────────────────────────────────────────────
// The canonical CV/cover-letter (applicationId=null) is the user's own
// uploaded .tex (or a PDF-as-is, format='pdf_uploaded'); tailored
// per-application copies are separate rows patched in place. See
// DECISIONS.md D8 / ROADMAP Fase 6.
export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  applicationId: uuid('application_id'), // null = canonical/base document, not tailored
  kind: varchar('kind', { length: 32 }).notNull(), // 'cv' | 'cover_letter' | 'application_email'
  format: cvFormatEnum('format').notNull(),
  content: text('content'), // markdown or .tex source; null for pdf_uploaded
  fileUrl: text('file_url'), // storage pointer (lib/file-storage.mjs) for rendered/uploaded PDFs and cover-letter bundles
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('documents_user_idx').on(t.userId),
  applicationIdx: index('documents_application_idx').on(t.applicationId),
}));

// ── applications ─────────────────────────────────────────────────────────
// The tracker. Mirrors data/applications.md rows, status constrained to
// applicationStatusEnum (== templates/states.yml). See set-status.mjs for
// the transition guards this table must eventually enforce at the API layer.
export const applications = pgTable('applications', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  jobId: uuid('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  evaluationId: uuid('evaluation_id').references(() => evaluations.id),
  status: applicationStatusEnum('status').notNull().default('evaluated'),
  appliedAt: timestamp('applied_at', { withTimezone: true }),
  via: varchar('via', { length: 128 }), // agency/recruiter tag, mirrors tracker's via= field
  notes: text('notes'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userJobUnique: uniqueIndex('applications_user_job_unique').on(t.userId, t.jobId),
  userStatusIdx: index('applications_user_status_idx').on(t.userId, t.status),
}));

// ── chat_messages ────────────────────────────────────────────────────────
// D9 (server/DECISIONS.md, D7.3 confirmed): one conversation per application
// — applicationId itself is the conversation key, no separate "conversations"
// table (a 1:1 relationship needs no extra join entity). Auto-seeded with a
// zero-cost first message on a right/up swipe (chat/seed.mjs, reusing the
// evaluation report already generated by the daily pipeline — never a fresh
// LLM call just to say hello). CV/cover-letter regeneration from within the
// chat stays a deliberate action (routes.mjs's /regenerate-cv,
// /regenerate-cover-letter), never automatic — same cost-gating philosophy
// as the rest of Fase 6, confirmed by the user over the roadmap's literal
// "auto-generate on every like" framing.
export const chatMessages = pgTable('chat_messages', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  applicationId: uuid('application_id').notNull().references(() => applications.id, { onDelete: 'cascade' }),
  role: chatRoleEnum('role').notNull(),
  content: text('content').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  applicationIdx: index('chat_messages_application_idx').on(t.applicationId),
}));

// ── apply_analyses ───────────────────────────────────────────────────────
// Fase 5 output: can this application be submitted with one click, or not?
export const applyAnalyses = pgTable('apply_analyses', {
  id: uuid('id').primaryKey().defaultRandom(),
  jobId: uuid('job_id').notNull().references(() => jobs.id, { onDelete: 'cascade' }),
  mode: applyModeEnum('mode').notNull(),
  atsVendor: varchar('ats_vendor', { length: 64 }), // greenhouse | lever | ashby | workday | ...
  formInventory: jsonb('form_inventory'), // field list from the Playwright inspection pass
  hasCaptcha: boolean('has_captcha').notNull().default(false),
  requiresLogin: boolean('requires_login').notNull().default(false),
  analyzedAt: timestamp('analyzed_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  jobIdx: uniqueIndex('apply_analyses_job_unique').on(t.jobId),
}));

// ── contact_lookups ──────────────────────────────────────────────────────
// One row per (user, application) — the recruiter contact Apollo found (if
// any) for that application's company, plus both drafted messages, so the
// UI never has to re-trigger the (credit-consuming) Apollo call just to
// redisplay them. Upsert-on-applicationId, same "re-running replaces the
// prior result" pattern as apply_analyses's upsert-on-jobId — see
// modules/apply-analysis/repo.mjs. Only ever inserted when Apollo actually
// found a contact; a failed/no-match/no-quota lookup is never persisted.
export const contactLookups = pgTable('contact_lookups', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  applicationId: uuid('application_id').notNull().references(() => applications.id, { onDelete: 'cascade' }),
  name: text('name'),
  title: text('title'),
  email: text('email'),
  emailVerified: boolean('email_verified').notNull().default(false),
  linkedinUrl: text('linkedin_url'),
  source: contactSourceEnum('source').notNull().default('apollo'),
  draftLinkedinMessage: text('draft_linkedin_message'),
  draftEmailSubject: text('draft_email_subject'),
  draftEmailBody: text('draft_email_body'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  applicationUnique: uniqueIndex('contact_lookups_application_unique').on(t.applicationId),
}));

// ── email_events ─────────────────────────────────────────────────────────
// Outbound digests and inbound recruiter replies (reply-watch.mjs equivalent).
export const emailEvents = pgTable('email_events', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  direction: varchar('direction', { length: 16 }).notNull(), // 'outbound' | 'inbound'
  kind: varchar('kind', { length: 32 }).notNull(), // 'digest' | 'reply' | 'followup'
  applicationId: uuid('application_id').references(() => applications.id),
  subject: text('subject'),
  body: text('body'),
  classifiedAs: varchar('classified_as', { length: 64 }), // reply-watch classification result
  // Gmail message id (inbound only) — dedup key so re-running gmail ingest
  // doesn't re-record the same reply. NULL for outbound/digest rows; a
  // unique index tolerates multiple NULLs in Postgres (NULL <> NULL).
  externalMessageId: text('external_message_id'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (t) => ({
  userIdx: index('email_events_user_idx').on(t.userId),
  externalMsgUnique: uniqueIndex('email_events_external_msg_unique').on(t.userId, t.externalMessageId),
}));

// ── relations (for Drizzle's relational query API) ───────────────────────
export const usersRelations = relations(users, ({ many }) => ({
  searchProfiles: many(searchProfiles),
  evaluations: many(evaluations),
  swipes: many(swipes),
  documents: many(documents),
  applications: many(applications),
  emailEvents: many(emailEvents),
  sessions: many(sessions),
  accounts: many(accounts),
}));

export const sessionsRelations = relations(sessions, ({ one }) => ({
  user: one(users, { fields: [sessions.userId], references: [users.id] }),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));

export const jobsRelations = relations(jobs, ({ many }) => ({
  evaluations: many(evaluations),
  swipes: many(swipes),
  applications: many(applications),
}));

export const applicationsRelations = relations(applications, ({ one, many }) => ({
  user: one(users, { fields: [applications.userId], references: [users.id] }),
  job: one(jobs, { fields: [applications.jobId], references: [jobs.id] }),
  evaluation: one(evaluations, { fields: [applications.evaluationId], references: [evaluations.id] }),
  documents: many(documents),
  emailEvents: many(emailEvents),
  contactLookups: many(contactLookups),
}));

export const contactLookupsRelations = relations(contactLookups, ({ one }) => ({
  user: one(users, { fields: [contactLookups.userId], references: [users.id] }),
  application: one(applications, { fields: [contactLookups.applicationId], references: [applications.id] }),
}));
