import { requireAuth } from '../auth/require-auth.mjs';
import { CvNotFoundError } from '../evaluate/documents-repo.mjs';
import { ApplicationNotFoundError, InsufficientJdError } from '../tailor/errors.mjs';
import { FabricationGuardrailError as CvFabricationGuardrailError } from '../tailor/run-cv-tailor.mjs';
import { FabricationGuardrailError as CoverLetterFabricationGuardrailError } from '../tailor/run-cover-letter-tailor.mjs';
import { LlmCredentialsMissingError, LlmModelNotConfiguredError } from '../llm/resolve.mjs';
import { listMessages } from './repo.mjs';
import { sendChatMessage, regenerateCvViaChat, regenerateCoverLetterViaChat } from './run-chat.mjs';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fase 6 chat layer (D7.3 confirmed by the user, D9 in server/DECISIONS.md)
 * — an ADDITIONAL conversational layer over the one-shot CV/cover-letter/
 * apply-email generation already built, not a replacement (the modal/PDF/
 * diff work in modules/tailor stays exactly as-is). One conversation per
 * application; auto-seeded with a zero-cost opening message on a right/up
 * swipe (see swipes/repo.mjs's createSwipe, chat/seed.mjs). CV/cover-letter
 * regeneration from within the chat stays a deliberate action here (never
 * automatic), same cost-gating philosophy as the rest of Fase 6.
 */
export default async function chatRoutes(app) {
  app.addHook('preHandler', requireAuth);

  app.setErrorHandler((err, request, reply) => {
    if (err instanceof ApplicationNotFoundError || err instanceof CvNotFoundError) {
      reply.code(404);
      reply.send({ error: err.message });
      return;
    }
    if (err instanceof InsufficientJdError || err instanceof CvFabricationGuardrailError || err instanceof CoverLetterFabricationGuardrailError) {
      reply.code(422);
      reply.send({ error: err.message, ...(err.violations ? { violations: err.violations } : {}) });
      return;
    }
    if (err instanceof LlmCredentialsMissingError || err instanceof LlmModelNotConfiguredError) {
      reply.code(422);
      reply.send({ error: err.message });
      return;
    }
    app.log.error({ err }, 'chat request failed');
    reply.code(500);
    reply.send({ error: 'chat request failed' });
  });

  app.get('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return listMessages(request.userId, request.params.applicationId);
  });

  app.post('/:applicationId', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    const message = request.body?.message;
    if (typeof message !== 'string' || message.trim().length === 0) {
      reply.code(400);
      return { error: 'message must be a non-empty string' };
    }
    return sendChatMessage(request.userId, request.params.applicationId, message.trim());
  });

  app.post('/:applicationId/regenerate-cv', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return regenerateCvViaChat(request.userId, request.params.applicationId);
  });

  app.post('/:applicationId/regenerate-cover-letter', async (request, reply) => {
    if (!UUID_RE.test(request.params.applicationId)) {
      reply.code(400);
      return { error: 'applicationId must be a UUID' };
    }
    return regenerateCoverLetterViaChat(request.userId, request.params.applicationId);
  });
}
