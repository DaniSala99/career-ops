import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../../config.mjs';

// Signs the digest's one-click "interested/discard" links. Reuses
// config.auth.secret (already a required 32+ char secret) rather than
// minting a second one — this token has no relationship to a login session,
// it just needs to be unforgeable and tamper-evident.

function base64url(input) {
  return Buffer.from(input).toString('base64url');
}

function sign(payloadB64) {
  return createHmac('sha256', config.auth.secret).update(payloadB64).digest('base64url');
}

/**
 * @param {{userId: string, jobId: string, direction: 'left'|'right'|'up'|'save'}} params
 * @returns {string} `<payload>.<signature>`, both base64url
 */
export function signSwipeToken({ userId, jobId, direction }) {
  const exp = Math.floor(Date.now() / 1000) + config.mail.swipeLinkTtlHours * 3600;
  const payloadB64 = base64url(JSON.stringify({ userId, jobId, direction, exp }));
  return `${payloadB64}.${sign(payloadB64)}`;
}

/**
 * @param {string} token
 * @returns {{userId: string, jobId: string, direction: string} | null} null if
 *   malformed, tampered, or expired — callers treat all three the same way.
 */
export function verifySwipeToken(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, signature] = parts;

  const expected = sign(payloadB64);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf-8'));
  } catch {
    return null;
  }
  if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) return null;
  if (!payload.userId || !payload.jobId || !payload.direction) return null;

  return { userId: payload.userId, jobId: payload.jobId, direction: payload.direction };
}
