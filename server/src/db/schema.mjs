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

// Fase 5 — classificazione del processo di application.
export const applyModeEnum = pgEnum('apply_mode', ['auto', 'assisted', 'manual']);

export const swipeDirectionEnum = pgEnum('swipe_direction', ['left', 'right', 'up', 'save']);

// 'pdf' = rendered from a tailored markdown/latex/html document (Fase 6 render
// orchestration); 'pdf_uploaded' = a user-uploaded PDF ingested as-is (Fase
// 6.3, not built yet) — kept distinct so a rendered artifact never gets
// confused with an unparsed upload that has no backing content.
// 'png' = a full-page screenshot of a filled-but-not-submitted application
// form (Fase 7 — modules/apply's prepareApplication), stored so the review
// step doesn't require re-running Playwright to see what was filled.
export const cvFormatEnum = pgEnum('cv_format', ['markdown', 'latex', 'html', 'pdf', 'pdf_uploaded', 'png']);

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
// The canonical CV lives as markdown (baseCv, format='markdown', applicationId=null);
// tailored per-application copies are separate rows. See DECISIONS.md / ROADMAP Fase 6.
export const documents = pgTable('documents', {
  id: uuid('id').primaryKey().defaultRandom(),
  userId: uuid('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  applicationId: uuid('application_id'), // null = canonical/base document, not tailored
  kind: varchar('kind', { length: 32 }).notNull(), // 'cv' | 'cover_letter'
  format: cvFormatEnum('format').notNull(),
  content: text('content'), // markdown or .tex source; null for pdf_uploaded
  fileUrl: text('file_url'), // storage pointer for rendered/uploaded PDFs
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
}));
