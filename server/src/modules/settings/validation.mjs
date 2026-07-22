import { z } from 'zod';

// Mirrors spendTierEnum + the digest-relevant columns on `users` in schema.mjs.
// email/name/id are intentionally excluded — this route is for the
// pipeline/digest preferences a Settings screen edits, not account identity
// (better-auth's own /api/auth/* surface owns email/password/name changes).
export const updateSettingsSchema = z.object({
  timezone: z.string().min(1).max(64).optional(),
  spendTier: z.enum(['economy', 'standard', 'premium']).optional(),
  digestHour: z.number().int().min(0).max(23).optional(),
  digestEnabled: z.boolean().optional(),
}).strict();
