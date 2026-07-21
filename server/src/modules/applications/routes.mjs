import { requireAuth } from '../auth/require-auth.mjs';
import { getJobById } from '../scan/jobs-repo.mjs';
import {
  createApplication,
  listApplicationsWithJobs,
  getApplicationWithJob,
  updateApplication,
  deleteApplication,
} from './repo.mjs';
import { createApplicationSchema, updateApplicationSchema, toDbValues, APPLICATION_STATUSES } from './validation.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function badRequest(reply, zodError) {
  reply.code(400);
  return { error: zodError.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

/**
 * The tracker (roadmap Fase 8) — mirrors data/applications.md, status
 * constrained to the same canonical states as templates/states.yml. No
 * transition-guard state machine here: set-status.mjs itself only validates
 * that the target state is canonical, it doesn't restrict which transitions
 * are legal, so this API doesn't invent a stricter rule the CLI never enforced.
 */
export default async function applicationsRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'applications request failed');
    reply.code(500);
    reply.send({ error: 'application operation failed' });
  });

  app.post('/', async (request, reply) => {
    const parsed = createApplicationSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error);

    const job = await getJobById(parsed.data.jobId);
    if (!job) {
      reply.code(404);
      return { error: 'job not found' };
    }

    const { row, created } = await createApplication(request.userId, toDbValues(parsed.data));
    reply.code(created ? 201 : 200);
    return row;
  });

  // Both list and single-item reads return { application, job } — a tracker
  // view has no use for a bare application row without the job it points to
  // (company/title/url). POST/PATCH act on the application itself and keep
  // returning the flat row (see below): a write-command result and a read
  // model don't have to share a shape.
  app.get('/', async (request, reply) => {
    const { status } = request.query ?? {};
    if (status !== undefined && !APPLICATION_STATUSES.includes(status)) {
      reply.code(400);
      return { error: `status must be one of: ${APPLICATION_STATUSES.join(', ')}` };
    }
    return listApplicationsWithJobs(request.userId, { status });
  });

  app.get('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      reply.code(400);
      return { error: 'id must be a UUID' };
    }
    const row = await getApplicationWithJob(request.userId, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'application not found' };
    }
    return row;
  });

  app.patch('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      reply.code(400);
      return { error: 'id must be a UUID' };
    }
    const parsed = updateApplicationSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error);

    const result = await updateApplication(request.userId, request.params.id, toDbValues(parsed.data));
    if (!result) {
      reply.code(404);
      return { error: 'application not found' };
    }
    // followupSeedCandidate mirrors set-status.mjs's own hook point/name for
    // the same event (a real transition into 'applied') — see repo.mjs.
    return { ...result.row, ...(result.transitionedToApplied ? { followupSeedCandidate: true } : {}) };
  });

  app.delete('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      reply.code(400);
      return { error: 'id must be a UUID' };
    }
    const row = await deleteApplication(request.userId, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'application not found' };
    }
    reply.code(204);
    return null;
  });
}
