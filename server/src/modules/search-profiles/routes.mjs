import { requireAuth } from '../auth/require-auth.mjs';
import {
  createSearchProfile,
  listSearchProfiles,
  getSearchProfile,
  updateSearchProfile,
  deleteSearchProfile,
} from './repo.mjs';
import { createSearchProfileSchema, updateSearchProfileSchema, toDbValues } from './validation.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function badRequest(reply, zodError) {
  reply.code(400);
  return { error: zodError.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}

/**
 * CRUD for the authenticated user's search criteria (titles, locations,
 * remote policy, salary floor, blacklist, deal-breakers, archetype) — the
 * per-user equivalent of portals.yml + config/profile.yml + modes/_profile.md.
 * No unique constraint on (userId): a user may keep several profiles (e.g.
 * different archetypes), matching search_profiles_user_idx in schema.mjs.
 */
export default async function searchProfilesRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'search-profiles request failed');
    reply.code(500);
    reply.send({ error: 'search profile operation failed' });
  });

  app.post('/', async (request, reply) => {
    const parsed = createSearchProfileSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error);

    const row = await createSearchProfile(request.userId, toDbValues(parsed.data));
    reply.code(201);
    return row;
  });

  app.get('/', async (request) => {
    return listSearchProfiles(request.userId);
  });

  app.get('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      reply.code(400);
      return { error: 'id must be a UUID' };
    }
    const row = await getSearchProfile(request.userId, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'search profile not found' };
    }
    return row;
  });

  app.patch('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      reply.code(400);
      return { error: 'id must be a UUID' };
    }
    const parsed = updateSearchProfileSchema.safeParse(request.body ?? {});
    if (!parsed.success) return badRequest(reply, parsed.error);

    const row = await updateSearchProfile(request.userId, request.params.id, toDbValues(parsed.data));
    if (!row) {
      reply.code(404);
      return { error: 'search profile not found' };
    }
    return row;
  });

  app.delete('/:id', async (request, reply) => {
    if (!UUID_RE.test(request.params.id)) {
      reply.code(400);
      return { error: 'id must be a UUID' };
    }
    const row = await deleteSearchProfile(request.userId, request.params.id);
    if (!row) {
      reply.code(404);
      return { error: 'search profile not found' };
    }
    reply.code(204);
    return null;
  });
}
