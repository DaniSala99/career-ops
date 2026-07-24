import { requireAuth } from '../auth/require-auth.mjs';
import { getApplicantProfile, upsertApplicantProfile } from './repo.mjs';
import { updateApplicantProfileSchema } from './validation.mjs';

/**
 * GET/PATCH /me/applicant-profile — the form-filling data Fase 7's
 * modules/apply needs (phone/LinkedIn/GitHub/portfolio/location/work
 * authorization/notice period, plus a user-maintained list of standing
 * answers to common application questions). Deliberately separate from
 * modules/settings (pipeline/digest preferences) — this is a distinct
 * concept (candidate-facing form data, not app behavior preferences).
 */
export default async function applicantProfileRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'applicant-profile request failed');
    reply.code(500);
    reply.send({ error: 'applicant-profile operation failed' });
  });

  app.get('/', async (request) => {
    return getApplicantProfile(request.userId);
  });

  app.patch('/', async (request, reply) => {
    const parsed = updateApplicantProfileSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    return upsertApplicantProfile(request.userId, parsed.data);
  });
}
