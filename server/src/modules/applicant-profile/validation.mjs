import { z } from 'zod';

// Fase 7's form-filling data source — never LLM-written (see schema.mjs's
// comment on applicantProfiles): the user types every value here themselves.
// customAnswers.questionPattern is matched as a case-insensitive substring
// against a form field's label text; answer is copied verbatim, never
// generated.
export const updateApplicantProfileSchema = z.object({
  phone: z.string().max(32).nullable().optional(),
  linkedinUrl: z.string().max(500).nullable().optional(),
  githubUrl: z.string().max(500).nullable().optional(),
  portfolioUrl: z.string().max(500).nullable().optional(),
  location: z.string().max(128).nullable().optional(),
  workAuthorization: z.string().max(2000).nullable().optional(),
  noticePeriodDays: z.number().int().min(0).max(365).nullable().optional(),
  customAnswers: z.array(z.object({
    questionPattern: z.string().min(1).max(200),
    answer: z.string().min(1).max(5000),
  })).max(50).optional(),
}).strict();
