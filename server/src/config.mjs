import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required — see server/.env.example'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required — see server/.env.example'),

  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL_ECONOMY: z.string().default('claude-haiku-4-5-20251001'),
  ANTHROPIC_MODEL_PREMIUM: z.string().default('claude-sonnet-5'),

  EVAL_PREMIUM_SCORE_THRESHOLD: z.coerce.number().min(1).max(5).default(3.8),

  // D11.2/D13: encrypts each user's bring-your-own LLM API key at rest
  // (modules/llm/crypto.mjs, AES-256-GCM) — required only once a user
  // actually saves BYOK credentials; optional here so existing hosted-only
  // deployments don't need it until they use that feature. Generate with
  // `openssl rand -hex 32` (exactly 32 raw bytes / 64 hex chars).
  CREDENTIALS_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'CREDENTIALS_ENCRYPTION_KEY must be 64 hex chars (32 bytes) — generate with `openssl rand -hex 32`').optional(),

  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters — generate one with `openssl rand -base64 32`'),
  AUTH_BASE_URL: z.string().url().optional(),
  AUTH_TRUSTED_ORIGINS: z.string().optional(), // comma-separated
  // Fase 9 (real-world test prep): better-auth's session cookie defaults to
  // `sameSite: 'lax'`, which browsers will NOT send on a cross-origin
  // fetch()/XHR (only on top-level navigations and GET) — exactly the shape
  // of every authenticated call swipe-web makes. Fine for plain localhost
  // dev (same-site enough in practice); breaks the moment frontend and API
  // sit on genuinely different origins, e.g. two different GitHub Codespaces
  // port-forwarding subdomains. An explicit opt-in, not inferred from
  // NODE_ENV/URLs, so local dev behavior never silently changes.
  AUTH_CROSS_ORIGIN_COOKIES: z.coerce.boolean().default(false),

  SCAN_CRON: z.string().default('0 6 * * *'), // daily 06:00 UTC
  // An hour after SCAN_CRON's default so the two global scans don't compete
  // for DB/network resources in the same window — see
  // docs/superpowers/specs/2026-08-05-reverse-ats-scan-integration-design.md.
  REVERSE_ATS_SCAN_CRON: z.string().default('0 7 * * *'),
  REVERSE_ATS_SCAN_SINCE_DAYS: z.coerce.number().int().positive().default(3),
  CANDIDATE_WINDOW_DAYS: z.coerce.number().int().positive().default(14),
  // Bounds findCandidateJobs' result: without this, a broad search profile
  // (e.g. a single common title keyword) against a large `jobs` table can
  // match thousands of rows, and runDailyPipelineForUser's per-candidate
  // liveness check — a real network call, before any budget gate — runs
  // sequentially over all of them. Found live: "engineer" alone matched
  // 9628 of 86384 scanned jobs, making POST /pipeline/run run for many
  // minutes inside one HTTP request until the client/proxy gave up
  // ("failed to fetch", even though the server kept working). Candidates
  // past this cap aren't lost — they have no evaluations row yet, so the
  // next run (manual or scheduled) picks them up, same as the existing
  // budget-stop behavior below.
  MAX_CANDIDATES_PER_RUN: z.coerce.number().int().positive().default(150),
  // Tier 2b of docs/superpowers/specs/2026-08-07-full-jd-fetch-design.md — the
  // generic headless-browser JD fallback (modules/pipeline/fetch-jd-fallback.mjs)
  // is the one deliberately slow per-candidate step (real page navigation, not
  // a lightweight API call like Workday's Tier 2a or liveness). Capped
  // separately and lower than MAX_CANDIDATES_PER_RUN so it can't reopen the
  // proxy-timeout problem the liveness concurrency fix already closed today —
  // candidates past this cap just keep no description this run, picked up
  // next time, same "not lost" pattern as the budget-stop below.
  MAX_BROWSER_JD_FETCHES_PER_RUN: z.coerce.number().int().nonnegative().default(30),
  // Caps evaluate calls per run independent of cost_usd — found live: the
  // existing $ budget check (getSpentTodayUsd >= dailyBudget) never trips
  // for a free-tier BYOK provider (Gemini's free tier reports costUsd:
  // "0.000000" on every real call), so nothing bounded how many sequential
  // real LLM calls (each ~10-25s observed live, doubled for any candidate
  // whose economy score clears EVAL_PREMIUM_SCORE_THRESHOLD and gets a
  // second premium-tier call) a single run could attempt — reopening the
  // same proxy-timeout risk MAX_CANDIDATES_PER_RUN closed for liveness, just
  // at the evaluate stage. Applies to both the manual "Cerca ora" trigger
  // and the scheduled worker; a candidate past the cap isn't lost, same
  // "picked up next run" pattern as every other cap in this file.
  // Lowered twice after live testing: an initial 5 wasn't safe because no
  // LLM provider call anywhere in this codebase had a timeout (see
  // LLM_CALL_TIMEOUT_MS below); then 2 still measured ~95s end-to-end via a
  // direct (non-HTTP) call — each "evaluation" can be up to 2 real calls
  // (economy, then premium if the score clears EVAL_PREMIUM_SCORE_THRESHOLD),
  // so 2 attempts is worst-case 4 calls. 1 keeps the worst case (2 calls *
  // LLM_CALL_TIMEOUT_MS + the liveness/JD-fetch pre-pass, ~25s observed
  // live) with real margin under the proxy's ~100s ceiling.
  MAX_EVALUATIONS_PER_RUN: z.coerce.number().int().positive().default(1),
  // Bounds a single LLM call (modules/llm/call-model.mjs) — found live: a
  // real Gemini call normally takes ~20-25s, but under free-tier rate-limit
  // pressure (hit while testing this same session — a real 503 "high
  // demand" from Gemini, and separately a request that appeared to hang far
  // longer than any successful call observed) nothing bounded how long the
  // dispatcher would wait. The underlying HTTP request may still complete in
  // the background (none of the three SDKs used here expose a clean abort
  // hook through this dispatcher), but the caller gets a definite answer
  // within this window instead of hanging indefinitely.
  LLM_CALL_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
  PRESCORE_MIN_MATCH_RATIO: z.coerce.number().min(0).max(1).default(0.2),
  DAILY_BUDGET_USD_ECONOMY: z.coerce.number().min(0).default(1),
  DAILY_BUDGET_USD_STANDARD: z.coerce.number().min(0).default(3),
  DAILY_BUDGET_USD_PREMIUM: z.coerce.number().min(0).default(10),
  WORKER_CONCURRENCY: z.coerce.number().int().positive().default(2),

  RESEND_API_KEY: z.string().min(1).optional(),
  DIGEST_FROM_EMAIL: z.string().default('career-ops <digest@career-ops.local>'),
  DIGEST_LIMIT: z.coerce.number().int().positive().max(50).default(5),
  SWIPE_LINK_TTL_HOURS: z.coerce.number().positive().default(168), // 7 days
  FOLLOWUP_DUE_DAYS: z.coerce.number().int().positive().default(7), // mirrors followup-cadence.mjs's applied_first default
  REPLY_LOOKBACK_DAYS: z.coerce.number().int().positive().default(7), // fallback window when the user has never had a digest

  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GMAIL_INGEST_CRON: z.string().default('0 */4 * * *'), // every 4 hours
  GMAIL_LOOKBACK_DAYS: z.coerce.number().int().positive().default(3),
});

const parsed = schema.safeParse(process.env);

if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  throw new Error(`Invalid server configuration:\n${issues}`);
}

export const config = {
  port: parsed.data.PORT,
  host: parsed.data.HOST,
  env: parsed.data.NODE_ENV,
  isProduction: parsed.data.NODE_ENV === 'production',

  databaseUrl: parsed.data.DATABASE_URL,
  redisUrl: parsed.data.REDIS_URL,

  llm: {
    anthropicApiKey: parsed.data.ANTHROPIC_API_KEY,
    // Fixed defaults for the 'anthropic_hosted'/'anthropic' providers
    // (modules/llm/resolve.mjs) — never toggled by a provider switch, unlike
    // the pre-D13 config these replaced (see resolve.mjs's own history: a
    // now-removed `LLM_PROVIDER` env var used to flip these to the Gemini
    // model names whenever a deployment set it to 'gemini' for D10's
    // free-tier local-dev workaround, which silently broke every
    // 'anthropic_hosted' user — the real Anthropic API request carried a
    // Gemini model name and would have 400'd. Caught live 2026-08-05 while
    // verifying the zip-CV tailoring path end-to-end.
    anthropicEconomyModel: parsed.data.ANTHROPIC_MODEL_ECONOMY,
    anthropicPremiumModel: parsed.data.ANTHROPIC_MODEL_PREMIUM,
    premiumScoreThreshold: parsed.data.EVAL_PREMIUM_SCORE_THRESHOLD,
    callTimeoutMs: parsed.data.LLM_CALL_TIMEOUT_MS,
    credentialsEncryptionKey: parsed.data.CREDENTIALS_ENCRYPTION_KEY,
  },

  auth: {
    secret: parsed.data.AUTH_SECRET,
    baseUrl: parsed.data.AUTH_BASE_URL || `http://localhost:${parsed.data.PORT}`,
    trustedOrigins: parsed.data.AUTH_TRUSTED_ORIGINS
      ? parsed.data.AUTH_TRUSTED_ORIGINS.split(',').map((s) => s.trim())
      : [],
    crossOriginCookies: parsed.data.AUTH_CROSS_ORIGIN_COOKIES,
  },

  pipeline: {
    scanCron: parsed.data.SCAN_CRON,
    reverseAtsScanCron: parsed.data.REVERSE_ATS_SCAN_CRON,
    reverseAtsScanSinceDays: parsed.data.REVERSE_ATS_SCAN_SINCE_DAYS,
    candidateWindowDays: parsed.data.CANDIDATE_WINDOW_DAYS,
    maxCandidatesPerRun: parsed.data.MAX_CANDIDATES_PER_RUN,
    maxBrowserJdFetchesPerRun: parsed.data.MAX_BROWSER_JD_FETCHES_PER_RUN,
    maxEvaluationsPerRun: parsed.data.MAX_EVALUATIONS_PER_RUN,
    prescoreMinMatchRatio: parsed.data.PRESCORE_MIN_MATCH_RATIO,
    dailyBudgetUsd: {
      economy: parsed.data.DAILY_BUDGET_USD_ECONOMY,
      standard: parsed.data.DAILY_BUDGET_USD_STANDARD,
      premium: parsed.data.DAILY_BUDGET_USD_PREMIUM,
    },
    workerConcurrency: parsed.data.WORKER_CONCURRENCY,
  },

  mail: {
    resendApiKey: parsed.data.RESEND_API_KEY,
    fromEmail: parsed.data.DIGEST_FROM_EMAIL,
    digestLimit: parsed.data.DIGEST_LIMIT,
    swipeLinkTtlHours: parsed.data.SWIPE_LINK_TTL_HOURS,
    followupDueDays: parsed.data.FOLLOWUP_DUE_DAYS,
    replyLookbackDays: parsed.data.REPLY_LOOKBACK_DAYS,
  },

  google: {
    clientId: parsed.data.GOOGLE_CLIENT_ID,
    clientSecret: parsed.data.GOOGLE_CLIENT_SECRET,
    gmailIngestCron: parsed.data.GMAIL_INGEST_CRON,
    gmailLookbackDays: parsed.data.GMAIL_LOOKBACK_DAYS,
  },
};
