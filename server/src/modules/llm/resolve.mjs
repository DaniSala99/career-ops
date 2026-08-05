import { config } from '../../config.mjs';
import { getUserLlmProvider, getDecryptedCredential } from './repo.mjs';

// Sensible built-in defaults per provider, used whenever the user hasn't
// overridden economyModel/premiumModel on their saved credential — picking
// a working model shouldn't require the user to already know current model
// names. anthropic_hosted/anthropic share the same D4 defaults; the other
// two are current (as of this project's cutoff) fast/capable pairs for
// their respective providers.
const DEFAULT_MODELS = {
  anthropic_hosted: { economy: config.llm.anthropicEconomyModel, premium: config.llm.anthropicPremiumModel },
  anthropic: { economy: config.llm.anthropicEconomyModel, premium: config.llm.anthropicPremiumModel },
  // 'gemini-2.5-flash'/'-pro' were the defaults here until this was verified
  // live against a real, newly-issued Gemini API key (2026-08-03): Google
  // now rejects both with a 404 ("no longer available to new users"), even
  // though they still appear in the ListModels response — a real, silent
  // trap for exactly this project's target user (BYOK on the free tier).
  // '-latest' aliases avoid re-hardcoding a version number that will keep
  // rotting the same way. Both tiers point at flash, not flash/pro, because
  // the free tier's actual quota for gemini-pro-latest was verified to be
  // `limit: 0` (RESOURCE_EXHAUSTED, not a transient rate limit) — silently
  // defaulting the premium tier to a model this provider's own free plan can
  // never serve would turn every score >= the premium threshold into a
  // guaranteed 500. A user on a paid Gemini plan can still opt into a real
  // two-tier split by setting economyModel/premiumModel explicitly on their
  // saved credential (PUT /me/llm-credentials/gemini already accepts both).
  gemini: { economy: 'gemini-flash-latest', premium: 'gemini-flash-latest' },
  // Also the fallback economy/premium PAIR suggested when a user points
  // openai_compatible at a custom endpoint (e.g. Ollama) without setting
  // their own model names — see LlmCredentialsMissingError below for why
  // this alone isn't enough for that case.
  openai_compatible: { economy: 'gpt-4o-mini', premium: 'gpt-4o' },
};

export class LlmCredentialsMissingError extends Error {
  constructor(provider) {
    super(`user selected LLM provider '${provider}' but has no saved credentials for it — save one via PUT /me/llm-credentials, or switch back to 'anthropic_hosted'`);
    this.name = 'LlmCredentialsMissingError';
  }
}

export class LlmModelNotConfiguredError extends Error {
  constructor(provider) {
    super(`no model name configured for provider '${provider}' at a custom endpoint — set economyModel/premiumModel explicitly when saving this credential (a custom baseUrl, e.g. a local Ollama, has no universal default model name)`);
    this.name = 'LlmModelNotConfiguredError';
  }
}

/**
 * Resolves which LLM this user's calls should actually use — the one
 * function every call site (evaluate/tailor/cover-letter/apply-email/
 * documents-import/chat) goes through instead of hardcoding
 * config.llm.anthropicApiKey directly (D7.2/D10, server/DECISIONS.md).
 * Defaults to 'anthropic_hosted' (today's D4 behavior, this SERVER's own
 * key) for every user who hasn't opted into bring-your-own-key.
 *
 * @param {string} userId
 * @returns {Promise<{provider: string, apiKey: string|null, baseUrl: string|null,
 *   economyModel: string, premiumModel: string}>}
 */
export async function resolveLlmConfig(userId) {
  const provider = await getUserLlmProvider(userId);

  if (provider === 'anthropic_hosted') {
    return {
      provider,
      apiKey: config.llm.anthropicApiKey ?? null,
      baseUrl: null,
      economyModel: DEFAULT_MODELS.anthropic_hosted.economy,
      premiumModel: DEFAULT_MODELS.anthropic_hosted.premium,
    };
  }

  const cred = await getDecryptedCredential(userId, provider);
  if (!cred) throw new LlmCredentialsMissingError(provider);

  const isCustomEndpoint = provider === 'openai_compatible' && cred.baseUrl;
  const economyModel = cred.economyModel ?? DEFAULT_MODELS[provider]?.economy;
  const premiumModel = cred.premiumModel ?? DEFAULT_MODELS[provider]?.premium;
  if (isCustomEndpoint && (!cred.economyModel || !cred.premiumModel)) {
    // A custom endpoint (e.g. Ollama) has no universal "gpt-4o" equivalent
    // to fall back to — silently defaulting there would just produce a
    // confusing 404 from the user's own server instead of a clear error.
    throw new LlmModelNotConfiguredError(provider);
  }

  return {
    provider,
    apiKey: cred.apiKey,
    baseUrl: cred.baseUrl ?? null,
    economyModel,
    premiumModel,
  };
}
