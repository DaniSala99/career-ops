import { config } from '../../config.mjs';
import { callModel as callAnthropic } from './anthropic-client.mjs';
import { callModel as callGemini } from './gemini-client.mjs';

/**
 * Single entry point every caller (run-evaluate.mjs, modules/tailor) imports
 * instead of a provider-specific client directly — dispatches on
 * config.llm.provider (DECISIONS.md D10). Anthropic stays the default/
 * production provider (D4); Gemini is a free-tier alternative for local
 * testing without Anthropic billing. Both sides implement the same
 * {model, systemPrompt, userMessage, tier} -> {text, usage} shape, so this
 * function is the only place that needs to know both exist.
 *
 * @param {{model: string, systemPrompt: string, userMessage: string, tier: 'economy'|'premium'}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}}>}
 */
export function callModel(params) {
  return config.llm.provider === 'gemini' ? callGemini(params) : callAnthropic(params);
}
