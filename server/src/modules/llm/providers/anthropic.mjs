import Anthropic from '@anthropic-ai/sdk';

const MAX_TOKENS = 8000; // well under the ~16K non-streaming timeout threshold

// One client per apiKey, not a single module-level singleton like the old
// evaluate/anthropic-client.mjs had — D7.2/D10 means the key varies per user
// (hosted vs. bring-your-own), so a single cached client would leak one
// user's key onto another user's call. Cached by key so a hot path (this
// server's own hosted key, reused by every 'anthropic_hosted' user) doesn't
// reconstruct a client on every call.
const clientsByKey = new Map();

function getClient(apiKey) {
  if (!apiKey) throw new Error('anthropic provider: no API key configured');
  let client = clientsByKey.get(apiKey);
  if (!client) {
    client = new Anthropic({ apiKey });
    clientsByKey.set(apiKey, client);
  }
  return client;
}

/**
 * Anthropic provider implementation for modules/llm/call-model.mjs — the
 * same call shape/logic previously in evaluate/anthropic-client.mjs
 * (moved here verbatim, parameterized by apiKey instead of reading
 * config.llm.anthropicApiKey directly, D7.2/D10) so both the hosted D4
 * funnel and a user's own Anthropic BYOK key share one implementation.
 *
 * @param {{apiKey: string, model: string, systemPrompt: string, userMessage: string,
 *   tier: 'economy'|'premium', documentBase64?: string, history?: {role: string, content: string}[]}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}}>}
 */
export async function callAnthropic({ apiKey, model, systemPrompt, userMessage, tier, documentBase64, history }) {
  const content = documentBase64
    ? [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: documentBase64 } },
        { type: 'text', text: userMessage },
      ]
    : userMessage;

  const messages = [
    ...(history ?? []).map((m) => ({ role: m.role, content: m.content })),
    { role: 'user', content },
  ];

  const params = { model, max_tokens: MAX_TOKENS, system: systemPrompt, messages };

  if (tier === 'premium') {
    params.thinking = { type: 'adaptive' };
    params.output_config = { effort: 'high' };
  }

  const response = await getClient(apiKey).messages.create(params);

  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();

  if (!text) {
    throw new Error(`anthropic provider: ${model} returned no text content (stop_reason: ${response.stop_reason})`);
  }

  return {
    text,
    usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens },
  };
}
