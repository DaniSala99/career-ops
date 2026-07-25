import { GoogleGenerativeAI } from '@google/generative-ai';
import { config } from '../../config.mjs';

let client = null;

function getClient() {
  if (!config.llm.geminiApiKey) {
    throw new Error('evaluate: GEMINI_API_KEY is not set — see server/.env.example');
  }
  if (!client) {
    client = new GoogleGenerativeAI(config.llm.geminiApiKey);
  }
  return client;
}

/**
 * Gemini equivalent of ./anthropic-client.mjs's callModel — same
 * {model, systemPrompt, userMessage, tier} in, {text, usage} out shape, so
 * ./llm-client.mjs can dispatch to either without callers knowing which
 * provider is active (DECISIONS.md D10). Mirrors the proven request shape
 * from ../../../../gemini-eval.mjs (system prompt and user message as two
 * plain text parts, no dedicated system-role field) rather than inventing an
 * untested one. `tier` is accepted for interface parity but unused here —
 * unlike Anthropic's thinking/effort knobs (D4), this SDK version has no
 * equivalent for the premium pass; the free-tier model just runs twice.
 *
 * @param {{model: string, systemPrompt: string, userMessage: string, tier: 'economy'|'premium'}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}}>}
 */
export async function callModel({ model, systemPrompt, userMessage }) {
  const generativeModel = getClient().getGenerativeModel({
    model,
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 8192,
    },
  });

  const result = await generativeModel.generateContent([
    { text: systemPrompt },
    { text: userMessage },
  ]);

  const text = (result.response.text() || '').trim();
  if (!text) {
    const finishReason = result.response.candidates?.[0]?.finishReason ?? 'unknown';
    throw new Error(`evaluate: ${model} returned no text content (finishReason: ${finishReason})`);
  }

  const usage = result.response.usageMetadata ?? {};
  return {
    text,
    usage: {
      inputTokens: usage.promptTokenCount ?? 0,
      outputTokens: usage.candidatesTokenCount ?? 0,
    },
  };
}
