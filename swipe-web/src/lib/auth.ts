import { apiFetch } from './api';
import type { SessionUser } from './types';

// Hits better-auth's own REST surface directly (server/src/modules/auth/routes.mjs
// mounts the whole /api/auth/* catch-all) instead of pulling in better-auth's
// client SDK — this app only needs three calls, not the full client.

export async function signUp(email: string, password: string, name: string): Promise<SessionUser> {
  const result = await apiFetch<{ user: SessionUser }>('/api/auth/sign-up/email', {
    method: 'POST',
    body: JSON.stringify({ email, password, name }),
  });
  return result.user;
}

export async function signIn(email: string, password: string): Promise<SessionUser> {
  const result = await apiFetch<{ user: SessionUser }>('/api/auth/sign-in/email', {
    method: 'POST',
    body: JSON.stringify({ email, password }),
  });
  return result.user;
}

export async function signOut(): Promise<void> {
  await apiFetch('/api/auth/sign-out', { method: 'POST' });
}

/** Returns null both when logged out and when the request itself fails. */
export async function getSession(): Promise<SessionUser | null> {
  try {
    const result = await apiFetch<{ user: SessionUser } | null>('/api/auth/get-session');
    return result?.user ?? null;
  } catch {
    return null;
  }
}
