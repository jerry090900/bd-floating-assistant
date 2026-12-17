import { normalizeBaseUrl } from './settings';

/**
 * Provider presets for quick API setup. Selecting a preset only fills the
 * Base URL and suggests models; the user can still edit every field by hand.
 */
export type FloatingProviderId =
  | 'openai'
  | 'openrouter'
  | 'groq'
  | 'deepseek'
  | 'custom';

export interface FloatingProviderPreset {
  id: FloatingProviderId;
  name: string;
  /** Empty for Custom: the user types their own Base URL. */
  baseUrl: string;
  models: readonly string[];
  keyHint: string;
}

export const FLOATING_PROVIDERS: readonly FloatingProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    keyHint: 'Create a key at platform.openai.com → API keys.',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      'free/kimi-k3',
      'google/gemini-2.0-flash-exp:free',
      'meta-llama/llama-3.3-70b-instruct:free',
    ],
    keyHint: 'Create a key at openrouter.ai → Keys. Free models end with :free.',
  },
  {
    id: 'groq',
    name: 'Groq',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'mixtral-8x7b-32768',
    ],
    keyHint: 'Create a key at console.groq.com → API Keys.',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyHint: 'Create a key at platform.deepseek.com → API keys.',
  },
  {
    id: 'custom',
    name: 'Custom',
    baseUrl: '',
    models: [],
    keyHint:
      'Use any OpenAI-compatible Base URL. A full /chat/completions URL also works.',
  },
];

export function getProviderPreset(
  id: FloatingProviderId = 'custom',
): FloatingProviderPreset {
  return (
    FLOATING_PROVIDERS.find(provider => provider.id === id) ??
    FLOATING_PROVIDERS[FLOATING_PROVIDERS.length - 1]
  );
}

/** Match a Base URL to a preset. Unknown or empty URLs are Custom. */
export function findProviderByBaseUrl(baseUrl: string): FloatingProviderId {
  const clean = normalizeBaseUrl(baseUrl).toLowerCase();
  if (!clean) {
    return 'custom';
  }
  const match = FLOATING_PROVIDERS.find(
    provider =>
      provider.id !== 'custom' &&
      normalizeBaseUrl(provider.baseUrl).toLowerCase() === clean,
  );
  return match ? match.id : 'custom';
}

export function providerNameForBaseUrl(baseUrl: string): string {
  return getProviderPreset(findProviderByBaseUrl(baseUrl)).name;
}
