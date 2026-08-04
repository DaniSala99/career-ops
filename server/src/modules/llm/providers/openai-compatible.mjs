import OpenAI from 'openai';

const clientsByKey = new Map(); // keyed by `${baseUrl}:${apiKey}` — see providers/anthropic.mjs for the caching rationale

/**
 * Covers real OpenAI AND a local/self-hosted Ollama AND any other
 * OpenAI-compatible endpoint (D7.2/D10, server/DECISIONS.md) — Ollama's own
 * HTTP API is OpenAI-compatible at `/v1/chat/completions`, so this is one
 * client implementation pointed at a different `baseUrl`, not a fourth
 * provider to maintain. `apiKey` may be empty/omitted for endpoints that
 * need no auth (Ollama's default local setup); the openai SDK requires
 * SOME string, so a placeholder is used in that case — it's never sent
 * anywhere meaningful, the endpoint simply ignores it.
 */
function getClient(apiKey, baseUrl) {
  const key = `${baseUrl ?? 'default'}:${apiKey ?? ''}`;
  let client = clientsByKey.get(key);
  if (!client) {
    client = new OpenAI({ apiKey: apiKey || 'not-needed', baseURL: baseUrl || undefined });
    clientsByKey.set(key, client);
  }
  return client;
}

/**
 * OpenAI-compatible provider implementation for modules/llm/call-model.mjs.
 * Same call shape as providers/anthropic.mjs/gemini.mjs. No reasoning-effort
 * tuning for the premium tier here either (v1 scope, D10, same honest
 * simplification as the Gemini provider) — tier only selects the model
 * name. `documentBase64` (PDF import) is rejected before reaching here for
 * any non-Anthropic provider.
 *
 * @param {{apiKey: string|null, baseUrl: string|null, model: string, systemPrompt: string,
 *   userMessage: string, history?: {role: string, content: string}[]}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}}>}
 */
export async function callOpenAiCompatible({ apiKey, baseUrl, model, systemPrompt, userMessage, history }) {
  const messages = [
    { role: 'system', content: systemPrompt },
    ...(history ?? []).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content: userMessage },
  ];

  const response = await getClient(apiKey, baseUrl).chat.completions.create({ model, messages });

  const text = (response.choices?.[0]?.message?.content ?? '').trim();
  if (!text) {
    throw new Error(`openai-compatible provider: ${model} returned no text content`);
  }

  return {
    text,
    usage: {
      inputTokens: response.usage?.prompt_tokens ?? 0,
      outputTokens: response.usage?.completion_tokens ?? 0,
    },
  };
}
