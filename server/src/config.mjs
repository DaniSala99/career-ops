import 'dotenv/config';
import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().positive().default(3000),
  HOST: z.string().default('0.0.0.0'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required — see server/.env.example'),
  REDIS_URL: z.string().min(1, 'REDIS_URL is required — see server/.env.example'),

  // See DECISIONS.md D10: 'anthropic' remains the default/production provider
  // (D4); 'gemini' is a free-tier local-dev alternative for testing without
  // Anthropic billing set up — same callModel({model, systemPrompt,
  // userMessage, tier}) shape either way (modules/evaluate/llm-client.mjs).
  LLM_PROVIDER: z.enum(['anthropic', 'gemini']).default('anthropic'),

  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL_ECONOMY: z.string().default('claude-haiku-4-5-20251001'),
  ANTHROPIC_MODEL_PREMIUM: z.string().default('claude-sonnet-5'),

  GEMINI_API_KEY: z.string().min(1).optional(),
  // Free-tier model, no billing required — see ../../gemini-eval.mjs's own
  // deprecation-tracking comment for why this needs periodic bumping.
  // 'gemini-flash-latest' is Google's own moving alias, not a pinned
  // snapshot — chosen deliberately after 'gemini-2.5-flash' (this file's
  // original default) turned out to already be blocked for new API keys
  // ("no longer available to new users", confirmed live 2026-07-25) despite
  // still being listed in the models catalog. A moving alias trades pin-down
  // reproducibility for not needing this bumped again on the next deprecation.
  GEMINI_MODEL_ECONOMY: z.string().default('gemini-flash-latest'),
  GEMINI_MODEL_PREMIUM: z.string().default('gemini-flash-latest'),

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
  CANDIDATE_WINDOW_DAYS: z.coerce.number().int().positive().default(14),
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
    provider: parsed.data.LLM_PROVIDER,
    anthropicApiKey: parsed.data.ANTHROPIC_API_KEY,
    geminiApiKey: parsed.data.GEMINI_API_KEY,
    // economyModel/premiumModel resolve to whichever provider is active —
    // callers (run-evaluate.mjs, modules/tailor) never branch on provider
    // themselves, only llm-client.mjs does.
    economyModel: parsed.data.LLM_PROVIDER === 'gemini'
      ? parsed.data.GEMINI_MODEL_ECONOMY
      : parsed.data.ANTHROPIC_MODEL_ECONOMY,
    premiumModel: parsed.data.LLM_PROVIDER === 'gemini'
      ? parsed.data.GEMINI_MODEL_PREMIUM
      : parsed.data.ANTHROPIC_MODEL_PREMIUM,
    premiumScoreThreshold: parsed.data.EVAL_PREMIUM_SCORE_THRESHOLD,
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
    candidateWindowDays: parsed.data.CANDIDATE_WINDOW_DAYS,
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
