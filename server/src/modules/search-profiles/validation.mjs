import { z } from 'zod';

// remotePolicy is a free-form varchar(32) in schema.mjs, not a pgEnum (unlike
// applicationStatusEnum/spendTierEnum/etc.) — the CLI's own config/profile.yml
// never constrains it to a fixed vocabulary (see location_flexibility in
// config/profile.example.yml), so this stays a validated string, not an enum.
const stringArray = z.array(z.string().min(1)).max(100);

export const createSearchProfileSchema = z.object({
  titles: stringArray.optional(),
  titleAliases: stringArray.optional(),
  locations: stringArray.optional(),
  remotePolicy: z.string().min(1).max(32).optional(),
  salaryMin: z.number().min(0).nullable().optional(),
  salaryCurrency: z.string().min(1).max(8).optional(),
  companyBlacklist: stringArray.optional(),
  dealBreakers: stringArray.optional(),
  archetype: z.string().max(10_000).nullable().optional(),
  isActive: z.boolean().optional(),
}).strict();

export const updateSearchProfileSchema = createSearchProfileSchema;

/**
 * Converts zod-validated input into Drizzle insert/update values. Only the
 * numeric() salary column needs conversion — Postgres numeric columns go in
 * (and come out) as strings via drizzle-orm, same as evaluations.score.
 */
export function toDbValues(parsed) {
  const values = { ...parsed };
  if (Object.prototype.hasOwnProperty.call(values, 'salaryMin') && values.salaryMin !== null) {
    values.salaryMin = String(values.salaryMin);
  }
  return values;
}
