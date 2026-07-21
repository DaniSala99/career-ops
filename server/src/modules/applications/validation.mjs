import { z } from 'zod';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Mirrors applicationStatusEnum in schema.mjs, which mirrors templates/states.yml
// one-to-one (ids, not labels — schema.mjs's own comment says to keep these in
// sync by hand since states.yml is the upstream source of truth).
export const APPLICATION_STATUSES = [
  'evaluated', 'applied', 'responded', 'interview',
  'offer', 'rejected', 'discarded', 'skip', 'hired',
];

// Fields a caller may set both at creation and later via PATCH. jobId is
// deliberately excluded here: it's the (userId, jobId) identity of the row
// (applications_user_job_unique), so it's required-once-only on create and
// immutable afterwards — see updateApplicationSchema below.
const mutableFields = {
  evaluationId: z.string().regex(UUID_RE, 'evaluationId must be a UUID').nullable().optional(),
  status: z.enum(APPLICATION_STATUSES).optional(),
  appliedAt: z.string().datetime({ message: 'appliedAt must be an ISO 8601 datetime' }).nullable().optional(),
  via: z.string().min(1).max(128).nullable().optional(),
  notes: z.string().max(10_000).nullable().optional(),
};

export const createApplicationSchema = z.object({
  jobId: z.string().regex(UUID_RE, 'jobId must be a UUID'),
  ...mutableFields,
}).strict();

export const updateApplicationSchema = z.object(mutableFields).strict();

/**
 * Converts zod-validated input into Drizzle insert/update values — only
 * appliedAt needs conversion (ISO string -> Date), same pattern as
 * run-scan.mjs's postedAt.
 */
export function toDbValues(parsed) {
  const values = { ...parsed };
  if (Object.prototype.hasOwnProperty.call(values, 'appliedAt') && values.appliedAt !== null) {
    values.appliedAt = new Date(values.appliedAt);
  }
  return values;
}
