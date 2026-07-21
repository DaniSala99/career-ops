import Anthropic from '@anthropic-ai/sdk';
import { config } from '../../config.mjs';

const MAX_TOKENS = 8000; // well under the ~16K non-streaming timeout threshold

let client = null;

function getClient() {
  if (!config.llm.anthropicApiKey) {
    throw new Error('evaluate: ANTHROPIC_API_KEY is not set — see server/.env.example');
  }
  if (!client) {
    client = new Anthropic({ apiKey: config.llm.anthropicApiKey });
  }
  return client;
}

/**
 * Calls a model with the given system/user prompt. Economy tier (Haiku 4.5)
 * gets a plain request — it doesn't support thinking/effort and sending
 * either 400s. Premium tier (Sonnet 5) gets adaptive thinking + high effort
 * for a higher-quality second pass, per DECISIONS.md D4.
 *
 * @param {{model: string, systemPrompt: string, userMessage: string, tier: 'economy'|'premium'}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}}>}
 */
export async function callModel({ model, systemPrompt, userMessage, tier }) {
  const params = {
    model,
    max_tokens: MAX_TOKENS,
    system: systemPrompt,
    messages: [{ role: 'user', content: userMessage }],
  };

  if (tier === 'premium') {
    params.thinking = { type: 'adaptive' };
    params.output_config = { effort: 'high' };
  }

  const response = await getClient().messages.create(params);

  const text = response.content
    .filter((block) => block.type === 'text')
    .map((block) => block.text)
    .join('\n')
    .trim();

  if (!text) {
    throw new Error(`evaluate: ${model} returned no text content (stop_reason: ${response.stop_reason})`);
  }

  return {
    text,
    usage: {
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    },
  };
}
