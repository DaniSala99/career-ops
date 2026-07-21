import { verifySwipeToken } from '../mail/swipe-token.mjs';
import { createSwipe } from './repo.mjs';

function htmlPage(title, message) {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title></head>
<body style="font-family: sans-serif; text-align: center; padding: 40px;">
<h2>${title}</h2><p>${message}</p></body></html>`;
}

/**
 * GET /digest-actions/swipe?token=... — the digest email's one-click
 * "interested/discard" links. Deliberately NOT behind requireAuth: an email
 * client has no session cookie, so the signed token itself is the auth (see
 * modules/mail/swipe-token.mjs). Re-clicking an already-used link is a no-op
 * (createSwipe is idempotent) rather than an error — that's what "monouso"
 * means in practice here, without a separate used-token table.
 */
export default async function swipeActionsRoutes(app) {
  app.get('/swipe', async (request, reply) => {
    const payload = verifySwipeToken(request.query?.token);
    if (!payload) {
      reply.code(400).type('text/html');
      return htmlPage('Link non valido', 'Questo link è scaduto o non valido. Apri l\'app per rivedere le tue offerte.');
    }

    try {
      await createSwipe(payload);
    } catch (err) {
      app.log.error({ err }, 'swipe action failed');
      reply.code(500).type('text/html');
      return htmlPage('Errore', 'Non siamo riusciti a salvare la tua preferenza. Riprova più tardi.');
    }

    const message = payload.direction === 'right' ? 'Interesse registrato ❤️' : 'Offerta scartata ✖️';
    reply.type('text/html');
    return htmlPage('Preferenza salvata', message);
  });
}
