import { resolveLlmConfig } from './resolve.mjs';
import { callAnthropic } from './providers/anthropic.mjs';
import { callGemini } from './providers/gemini.mjs';
import { callOpenAiCompatible } from './providers/openai-compatible.mjs';
import { config } from '../../config.mjs';

export class DocumentNotSupportedError extends Error {
  constructor(provider) {
    super(`PDF document input (CV import, modules/documents) is only supported with the Anthropic provider — the currently selected provider ('${provider}') has no equivalent wired up yet (v1 scope, D10 in server/DECISIONS.md). Switch to 'anthropic_hosted' or 'anthropic' to import a CV PDF.`);
    this.name = 'DocumentNotSupportedError';
  }
}

export class LlmCallTimeoutError extends Error {
  constructor(provider, timeoutMs) {
    super(`llm/call-model: ${provider} call did not respond within ${timeoutMs}ms`);
    this.name = 'LlmCallTimeoutError';
  }
}

/**
 * Bounds a provider call's wait time — found live (2026-08-07): none of the
 * three SDKs used here (Anthropic, @google/genai, the OpenAI-compatible
 * client) were given a per-call timeout, so a slow or rate-limited external
 * API could hang the caller indefinitely (observed: a real Gemini free-tier
 * call that took far longer than the ~20-25s normal case under load). The
 * real request may still complete in the background — none of these SDKs
 * expose an abort hook through this generic dispatcher — but the caller
 * gets a definite answer within `config.llm.callTimeoutMs` either way.
 */
function withTimeout(promise, provider) {
  const timeoutMs = config.llm.callTimeoutMs;
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new LlmCallTimeoutError(provider, timeoutMs)), timeoutMs);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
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
    result = await withTimeout(callAnthropic({ apiKey: resolved.apiKey, model, systemPrompt, userMessage, tier, documentBase64, history }), resolved.provider);
  } else if (resolved.provider === 'gemini') {
    result = await withTimeout(callGemini({ apiKey: resolved.apiKey, model, systemPrompt, userMessage, history }), resolved.provider);
  } else if (resolved.provider === 'openai_compatible') {
    result = await withTimeout(callOpenAiCompatible({ apiKey: resolved.apiKey, baseUrl: resolved.baseUrl, model, systemPrompt, userMessage, history }), resolved.provider);
  } else {
    throw new Error(`llm/call-model: unknown provider '${resolved.provider}'`);
  }

  return { ...result, model, provider: resolved.provider };
}
