import { GoogleGenAI } from '@google/genai';

const clientsByKey = new Map(); // same per-key caching rationale as providers/anthropic.mjs

function getClient(apiKey) {
  if (!apiKey) throw new Error('gemini provider: no API key configured');
  let client = clientsByKey.get(apiKey);
  if (!client) {
    client = new GoogleGenAI({ apiKey });
    clientsByKey.set(apiKey, client);
  }
  return client;
}

/**
 * Gemini provider implementation for modules/llm/call-model.mjs (D7.2/D10).
 * Same call shape as providers/anthropic.mjs, adapted to the Gemini SDK:
 * - Gemini's conversation roles are 'user'/'model', not 'user'/'assistant' —
 *   this is the one place that mapping happens.
 * - No adaptive-thinking/high-effort equivalent is configured for the
 *   premium tier here (v1 scope, D10) — tier only selects WHICH model
 *   (economyModel vs premiumModel), not extra reasoning config. An honest
 *   simplification, not a silent gap: documented in server/README.md.
 * - `documentBase64` (PDF import, modules/documents) is NOT supported here
 *   — call-model.mjs rejects it before reaching this function for any
 *   non-Anthropic provider (Fase 6.3's CV import stays Anthropic-only).
 *
 * @param {{apiKey: string, model: string, systemPrompt: string, userMessage: string,
 *   history?: {role: string, content: string}[]}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}}>}
 */
export async function callGemini({ apiKey, model, systemPrompt, userMessage, history }) {
  const contents = [
    ...(history ?? []).map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
    { role: 'user', parts: [{ text: userMessage }] },
  ];

  const response = await getClient(apiKey).models.generateContent({
    model,
    contents,
    config: { systemInstruction: systemPrompt },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error(`gemini provider: ${model} returned no text content`);
  }

  return {
    text,
    usage: {
      inputTokens: response.usageMetadata?.promptTokenCount ?? 0,
      outputTokens: response.usageMetadata?.candidatesTokenCount ?? 0,
    },
  };
}
