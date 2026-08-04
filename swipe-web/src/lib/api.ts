// Base URL of the multi-user server (server/, Fastify). Session auth is
// cookie-based (better-auth), so every request needs credentials: 'include'
// — the cookie is on the API's origin, not this app's.
export const API_URL = import.meta.env.VITE_API_URL ?? 'http://localhost:3000';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/**
 * Thin fetch wrapper: JSON in/out, credentials always included (session
 * cookie), non-2xx responses throw ApiError with the server's own error
 * message instead of a caller having to check response.ok everywhere.
 */
export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  // A real bug caught live: a POST with no `body` still carries this
  // `content-type: application/json` header, and Fastify's JSON body parser
  // rejects a truly empty body under that content-type with
  // FST_ERR_CTP_EMPTY_JSON_BODY (confirmed via a direct curl repro triggering
  // the same 500 the UI's "Analizza" button hit) — every write method here
  // needs at least `{}`, not just the ones that happen to have real fields.
  // DELETE added after a second real repro (the LLM settings "Elimina"
  // button, D11.2/D13): the original fix's method list missed it, and a
  // bodyless DELETE hits the exact same Fastify rejection.
  const needsBody = init.body === undefined
    && init.method !== undefined
    && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(init.method.toUpperCase());

  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    body: needsBody ? '{}' : init.body,
    credentials: 'include',
    headers: {
      'content-type': 'application/json',
      ...init.headers,
    },
  });

  // 204 No Content (DELETE) has no body to parse.
  const body = res.status === 204 ? null : await res.json().catch(() => null);

  if (!res.ok) {
    const message = (body && typeof body === 'object' && 'error' in body)
      ? String((body as { error: unknown }).error)
      : `request failed with status ${res.status}`;
    throw new ApiError(res.status, message);
  }

  return body as T;
}
