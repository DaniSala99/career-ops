import { requireAuth } from '../auth/require-auth.mjs';
import { upsertUserScheduler, removeUserScheduler } from '../pipeline/queue.mjs';
import { getUser, updateUser } from './repo.mjs';
import { updateSettingsSchema } from './validation.mjs';

function toPublicUser(user) {
  // Same shape for GET and PATCH — never echo back better-auth-only columns
  // (emailVerified/image) a Settings screen has no use for.
  const { id, email, name, timezone, spendTier, digestHour, digestEnabled } = user;
  return { id, email, name, timezone, spendTier, digestHour, digestEnabled };
}

/**
 * GET/PATCH /me — the authenticated user's own pipeline/digest preferences
 * (roadmap Fase 4's Settings screen; also closes the "reactive scheduler"
 * gap noted in server/README.md's modules/pipeline section: previously only
 * scripts/resync-schedulers.mjs, run by hand, picked up a digestHour/
 * timezone/digestEnabled change). A PATCH that touches any of those three
 * fields re-registers (or removes) this user's BullMQ scheduler immediately
 * via the same upsertUserScheduler/removeUserScheduler queue.mjs already
 * uses at worker startup — no restart, no manual resync needed.
 */
export default async function settingsRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    app.log.error({ err }, 'settings request failed');
    reply.code(500);
    reply.send({ error: 'settings operation failed' });
  });

  app.get('/', async (request, reply) => {
    const user = await getUser(request.userId);
    if (!user) {
      reply.code(404);
      return { error: 'user not found' };
    }
    return toPublicUser(user);
  });

  app.patch('/', async (request, reply) => {
    const parsed = updateSettingsSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }

    const updated = await updateUser(request.userId, parsed.data);
    if (!updated) {
      reply.code(404);
      return { error: 'user not found' };
    }

    const schedulingFieldsTouched = ['timezone', 'digestHour', 'digestEnabled']
      .some((f) => Object.prototype.hasOwnProperty.call(parsed.data, f));
    if (schedulingFieldsTouched) {
      if (updated.digestEnabled) {
        await upsertUserScheduler(updated);
      } else {
        await removeUserScheduler(updated.id);
      }
    }

    return toPublicUser(updated);
  });
}
