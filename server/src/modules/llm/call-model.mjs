import { resolveLlmConfig } from './resolve.mjs';
import { callAnthropic } from './providers/anthropic.mjs';
import { callGemini } from './providers/gemini.mjs';
import { callOpenAiCompatible } from './providers/openai-compatible.mjs';

export class DocumentNotSupportedError extends Error {
  constructor(provider) {
    super(`PDF document input (CV import, modules/documents) is only supported with the Anthropic provider — the currently selected provider ('${provider}') has no equivalent wired up yet (v1 scope, D10 in server/DECISIONS.md). Switch to 'anthropic_hosted' or 'anthropic' to import a CV PDF.`);
    this.name = 'DocumentNotSupportedError';
  }
}

/**
 * The single entry point every call site (evaluate/tailor/cover-letter/
 * apply-email/documents-import/chat) goes through instead of importing an
 * Anthropic-specific client directly (D7.2/D10, server/DECISIONS.md) —
 * resolves which provider+model this USER is configured for
 * (modules/llm/resolve.mjs) and dispatches to the matching provider
 * implementation. Every provider returns the same {text, usage} shape;
 * this adds `model`/`provider` to the result so callers can persist which
 * one actually produced this output (cost estimation, document.model, etc)
 * without needing to resolve it a second time themselves.
 *
 * @param {{userId: string, systemPrompt: string, userMessage: string, tier: 'economy'|'premium',
 *   documentBase64?: string, history?: {role: 'user'|'assistant', content: string}[]}} params
 * @returns {Promise<{text: string, usage: {inputTokens: number, outputTokens: number}, model: string, provider: string}>}
 */
export async function callModel({ userId, systemPrompt, userMessage, tier, documentBase64, history }) {
  const resolved = await resolveLlmConfig(userId);
  const model = tier === 'premium' ? resolved.premiumModel : resolved.economyModel;

  // `!== undefined`, not a truthiness check — an empty-but-explicitly-passed
  // documentBase64 (a real bug caught live: a zero-byte test file made a
  // truthiness check silently skip this guard and reach Gemini instead of
  // rejecting the request) must still be treated as "a document was
  // intended", not silently ignored.
  if (documentBase64 !== undefined && resolved.provider !== 'anthropic_hosted' && resolved.provider !== 'anthropic') {
    throw new DocumentNotSupportedError(resolved.provider);
  }

  let result;
  if (resolved.provider === 'anthropic_hosted' || resolved.provider === 'anthropic') {
    result = await callAnthropic({ apiKey: resolved.apiKey, model, systemPrompt, userMessage, tier, documentBase64, history });
  } else if (resolved.provider === 'gemini') {
    result = await callGemini({ apiKey: resolved.apiKey, model, systemPrompt, userMessage, history });
  } else if (resolved.provider === 'openai_compatible') {
    result = await callOpenAiCompatible({ apiKey: resolved.apiKey, baseUrl: resolved.baseUrl, model, systemPrompt, userMessage, history });
  } else {
    throw new Error(`llm/call-model: unknown provider '${resolved.provider}'`);
  }

  return { ...result, model, provider: resolved.provider };
}
