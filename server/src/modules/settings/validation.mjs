import { z } from 'zod';

// Mirrors spendTierEnum + the digest-relevant columns on `users` in schema.mjs.
// email/name/id are intentionally excluded — this route is for the
// pipeline/digest preferences a Settings screen edits, not account identity
// (better-auth's own /api/auth/* surface owns email/password/name changes).
// llmProvider (D7.2/D10) switches which LLM this user's calls resolve to —
// validated further in routes.mjs (must be 'anthropic_hosted', which needs
// no saved credential, or a provider the user already saved one for).
export const updateSettingsSchema = z.object({
  timezone: z.string().min(1).max(64).optional(),
  spendTier: z.enum(['economy', 'standard', 'premium']).optional(),
  digestHour: z.number().int().min(0).max(23).optional(),
  digestEnabled: z.boolean().optional(),
  llmProvider: z.enum(['anthropic_hosted', 'anthropic', 'gemini', 'openai_compatible']).optional(),
}).strict();

// A BYOK provider's saved credential (D7.2/D10) — never 'anthropic_hosted'
// (that path needs no row, see llm/resolve.mjs). apiKey is optional at the
// schema level because some endpoints need none (e.g. a local Ollama via
// openai_compatible) and because omitting it on an update leaves an
// existing key untouched (llm/repo.mjs's upsertCredential) — an explicit
// empty string clears it instead.
export const llmCredentialSchema = z.object({
  apiKey: z.string().optional(),
  baseUrl: z.string().url().optional(),
  economyModel: z.string().min(1).max(128).optional(),
  premiumModel: z.string().min(1).max(128).optional(),
}).strict();

// Apollo BYOK (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md).
// Single provider, unlike llmCredentialSchema — apiKey is required here (no
// Apollo endpoint that works without one, unlike a local Ollama).
export const apolloCredentialSchema = z.object({
  apiKey: z.string().min(1),
}).strict();
