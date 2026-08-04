import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { fromNodeHeaders } from 'better-auth/node';
import { db } from './db/client.mjs';
import { config } from './config.mjs';
import * as schema from './db/schema.mjs';

/**
 * better-auth instance, remapped onto this project's existing `users` table
 * instead of a parallel identity table (see schema.mjs's comment on `users`
 * and DECISIONS.md D1). `sessions`/`accounts`/`verifications` are new tables
 * with no pre-existing equivalent.
 */
export const auth = betterAuth({
  database: drizzleAdapter(db, {
    provider: 'pg',
    schema: { ...schema, user: schema.users },
  }),
  secret: config.auth.secret,
  baseURL: config.auth.baseUrl,
  trustedOrigins: config.auth.trustedOrigins,
  advanced: {
    // Postgres generates every id via the column's own defaultRandom(),
    // so ids stay native `uuid` like every other table (see schema.mjs).
    database: { generateId: false },
    // AUTH_CROSS_ORIGIN_COOKIES (Fase 9): the session cookie's default
    // `sameSite: 'lax'` is silently dropped by browsers on cross-origin
    // fetch()/XHR (only sent on top-level navigation/GET) — a real gap
    // found while prepping this app for a real-world test where the
    // frontend and API sit on two different forwarded Codespaces
    // subdomains. `sameSite: 'none'` requires `secure: true` (HTTPS-only)
    // by spec, which is exactly what both forwarded URLs are.
    ...(config.auth.crossOriginCookies
      ? { defaultCookieAttributes: { sameSite: 'none', secure: true } }
      : {}),
  },
  user: {
    modelName: 'users',
    additionalFields: {
      timezone: { type: 'string', required: false, input: false },
      spendTier: { type: 'string', required: false, input: false },
      digestHour: { type: 'number', required: false, input: false },
      digestEnabled: { type: 'boolean', required: false, input: false },
    },
  },
  session: { modelName: 'sessions' },
  account: { modelName: 'accounts' },
  verification: { modelName: 'verifications' },
  emailAndPassword: {
    enabled: true,
    // Resend now exists (modules/mail — Fase 3), but no verification-email
    // template/flow has been wired to it yet — leaving this off rather than
    // half-building email verification as a side effect of the digest work.
    requireEmailVerification: false,
  },
  // Only registered when real credentials are configured — same
  // optional-external-service pattern as ANTHROPIC_API_KEY/RESEND_API_KEY.
  // Used for linking a Gmail account to an *existing* session (accessType:
  // 'offline' + prompt: 'consent' so Google actually returns a refresh
  // token), not as a sign-in method — see modules/gmail.
  ...(config.google.clientId && config.google.clientSecret
    ? {
        socialProviders: {
          google: {
            clientId: config.google.clientId,
            clientSecret: config.google.clientSecret,
            accessType: 'offline',
            prompt: 'consent',
          },
        },
      }
    : {}),
});

/**
 * Resolves the current session from a Fastify request, for use in
 * preHandler hooks (see modules/auth/require-auth.mjs).
 *
 * @param {import('fastify').FastifyRequest} request
 * @returns {Promise<{session: object, user: object} | null>}
 */
export async function getSessionFromRequest(request) {
  return auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
}
