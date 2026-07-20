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
    economyModel: parsed.data.ANTHROPIC_MODEL_ECONOMY,
    premiumModel: parsed.data.ANTHROPIC_MODEL_PREMIUM,
    premiumScoreThreshold: parsed.data.EVAL_PREMIUM_SCORE_THRESHOLD,
  },
};
