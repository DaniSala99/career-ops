import { requireAuth } from '../auth/require-auth.mjs';
import { upsertUserScheduler, removeUserScheduler } from '../pipeline/queue.mjs';
import { getUser, updateUser } from './repo.mjs';
import { updateSettingsSchema, llmCredentialSchema, apolloCredentialSchema } from './validation.mjs';
import { listCredentialSummaries, upsertCredential, deleteCredential, getDecryptedCredential } from '../llm/repo.mjs';
import { EncryptionKeyMissingError } from '../llm/crypto.mjs';
import { getApolloCredentialSummary, upsertApolloCredential, deleteApolloCredential } from '../contacts/repo.mjs';

function toPublicUser(user) {
  // Same shape for GET and PATCH — never echo back better-auth-only columns
  // (emailVerified/image) a Settings screen has no use for.
  const { id, email, name, timezone, spendTier, digestHour, digestEnabled, llmProvider } = user;
  return { id, email, name, timezone, spendTier, digestHour, digestEnabled, llmProvider };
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

    // D7.2/D10: switching to a BYOK provider requires having already saved
    // credentials for it — never silently fall back to hosted, and never
    // let a user "activate" a provider with no key configured (a confusing
    // failure on the next LLM call otherwise, instead of a clear one now).
    if (parsed.data.llmProvider && parsed.data.llmProvider !== 'anthropic_hosted') {
      const cred = await getDecryptedCredential(request.userId, parsed.data.llmProvider);
      if (!cred) {
        reply.code(400);
        return { error: `no saved credentials for '${parsed.data.llmProvider}' — save one via PUT /me/llm-credentials/${parsed.data.llmProvider} first` };
      }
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

  // D7.2/D10: bring-your-own-key credential management, separate from the
  // llmProvider *switch* above (PATCH /) — a user can save a provider's
  // credentials without immediately activating them, and switching back to
  // one already saved needs no re-entry of the key.
  const BYOK_PROVIDERS = new Set(['anthropic', 'gemini', 'openai_compatible']);

  app.get('/llm-credentials', async (request) => {
    return listCredentialSummaries(request.userId);
  });

  app.put('/llm-credentials/:provider', async (request, reply) => {
    const { provider } = request.params;
    if (!BYOK_PROVIDERS.has(provider)) {
      reply.code(400);
      return { error: `provider must be one of: ${[...BYOK_PROVIDERS].join(', ')}` };
    }
    const parsed = llmCredentialSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    try {
      await upsertCredential(request.userId, provider, parsed.data);
    } catch (err) {
      if (err instanceof EncryptionKeyMissingError) {
        reply.code(500);
        return { error: err.message };
      }
      throw err;
    }
    const [summary] = (await listCredentialSummaries(request.userId)).filter((c) => c.provider === provider);
    return summary;
  });

  app.delete('/llm-credentials/:provider', async (request, reply) => {
    const { provider } = request.params;
    if (!BYOK_PROVIDERS.has(provider)) {
      reply.code(400);
      return { error: `provider must be one of: ${[...BYOK_PROVIDERS].join(', ')}` };
    }
    await deleteCredential(request.userId, provider);
    // Deleting the currently-active provider's credential reverts to hosted
    // — leaving llmProvider pointed at a now-nonexistent credential would
    // make the very next LLM call throw LlmCredentialsMissingError.
    const user = await getUser(request.userId);
    if (user?.llmProvider === provider) {
      await updateUser(request.userId, { llmProvider: 'anthropic_hosted' });
    }
    reply.code(204);
  });

  // Apollo BYOK (docs/superpowers/specs/2026-08-05-apollo-contacto-integration-design.md)
  // — single credential, no :provider param (unlike llm-credentials, Apollo
  // is one provider). Same never-echo-the-key shape as listCredentialSummaries.
  app.get('/apollo-credential', async (request) => {
    return getApolloCredentialSummary(request.userId);
  });

  app.put('/apollo-credential', async (request, reply) => {
    const parsed = apolloCredentialSchema.safeParse(request.body ?? {});
    if (!parsed.success) {
      reply.code(400);
      return { error: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    }
    await upsertApolloCredential(request.userId, parsed.data.apiKey);
    return getApolloCredentialSummary(request.userId);
  });

  app.delete('/apollo-credential', async (request, reply) => {
    await deleteApolloCredential(request.userId);
    reply.code(204);
  });
}
