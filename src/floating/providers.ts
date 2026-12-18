import {
  normalizeBaseUrl,
  type FloatingProtocol,
} from './providerEndpoint';

/**
 * Provider presets for quick API setup. A preset only fills defaults
 * (Base URL and protocol). Live model discovery is the source of truth;
 * `models` is a small fallback list shown when `/models` fails.
 */
export type FloatingProviderId =
  | 'openai'
  | 'openrouter'
  | 'gemini'
  | 'anthropic'
  | 'groq'
  | 'deepseek'
  | 'mistral'
  | 'cerebras'
  | 'ollama'
  | 'lmstudio'
  | 'custom';

export interface FloatingProviderPreset {
  id: FloatingProviderId;
  name: string;
  protocol: FloatingProtocol;
  /** Empty for Custom: the user types their own Base URL. */
  baseUrl: string;
  /** Fallback hints only. Live `/models` data replaces these. */
  models: readonly string[];
  keyHint: string;
  /** True for local servers that accept requests without an API key. */
  keyOptional: boolean;
}

export const FLOATING_PROVIDERS: readonly FloatingProviderPreset[] = [
  {
    id: 'openai',
    name: 'OpenAI',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.openai.com/v1',
    models: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4o'],
    keyHint: 'Create a key at platform.openai.com → API keys.',
    keyOptional: false,
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-compatible',
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      'google/gemini-2.0-flash-exp:free',
      'meta-llama/llama-3.3-70b-instruct:free',
    ],
    keyHint:
      'Create a key at openrouter.ai → Keys. Free models end with :free. The key is checked through /models/user.',
    keyOptional: false,
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    protocol: 'openai-compatible',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    models: [],
    keyHint: 'Create a key at aistudio.google.com → API keys.',
    keyOptional: false,
  },
  {
    id: 'anthropic',
    name: 'Anthropic',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    models: [],
    keyHint: 'Create a key at console.anthropic.com → API keys.',
    keyOptional: false,
  },
  {
    id: 'groq',
    name: 'Groq',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      'llama-3.3-70b-versatile',
      'llama-3.1-8b-instant',
      'mixtral-8x7b-32768',
    ],
    keyHint: 'Create a key at console.groq.com → API Keys.',
    keyOptional: false,
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.deepseek.com',
    models: ['deepseek-flash', 'deepseek-v4-pro'],
    keyHint: 'Create a key at platform.deepseek.com → API keys.',
    keyOptional: false,
  },
  {
    id: 'mistral',
    name: 'Mistral',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.mistral.ai/v1',
    models: [],
    keyHint: 'Create a key at console.mistral.ai → API keys.',
    keyOptional: false,
  },
  {
    id: 'cerebras',
    name: 'Cerebras',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.cerebras.ai/v1',
    models: [],
    keyHint: 'Create a key at cloud.cerebras.ai → API keys.',
    keyOptional: false,
  },
  {
    id: 'ollama',
    name: 'Ollama (Local / PC)',
    protocol: 'ollama',
    baseUrl: 'http://localhost:11434',
    models: [],
    keyHint:
      'Start Ollama on your PC or phone. The API key is optional. For a PC on your Wi-Fi, use http://<PC-IP>:11434 and add that IP to network_security_config.xml (see README).',
    keyOptional: true,
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local / PC)',
    protocol: 'openai-compatible',
    baseUrl: 'http://localhost:1234/v1',
    models: [],
    keyHint:
      'Start the LM Studio local server. The API key is optional. For a PC on your Wi-Fi, use http://<PC-IP>:1234/v1 and add that IP to network_security_config.xml (see README).',
    keyOptional: true,
  },
  {
    id: 'custom',
    name: 'Custom',
    protocol: 'openai-compatible',
    baseUrl: '',
    models: [],
    keyHint:
      'Use any OpenAI-compatible URL, or pick the Anthropic or Ollama protocol. A full /chat/completions URL also works.',
    keyOptional: false,
  },
];

const CUSTOM_PRESET = FLOATING_PROVIDERS[FLOATING_PROVIDERS.length - 1];

export function getProviderPreset(
  id: string = 'custom',
): FloatingProviderPreset {
  return (
    FLOATING_PROVIDERS.find(provider => provider.id === id) ?? CUSTOM_PRESET
  );
}

function normalizeForMatch(url: string): string {
  return normalizeBaseUrl(url)
    .toLowerCase()
    .replace(/\/v1beta\/openai\/?$/, '/v1beta/openai');
}

/** Match a Base URL to a preset. Unknown or empty URLs are Custom. */
export function findProviderByBaseUrl(baseUrl: string): FloatingProviderId {
  const clean = normalizeForMatch(baseUrl);
  if (!clean) {
    return 'custom';
  }
  const exact = FLOATING_PROVIDERS.find(
    provider =>
      provider.id !== 'custom' &&
      normalizeForMatch(provider.baseUrl) === clean,
  );
  if (exact) {
    return exact.id;
  }
  for (const provider of FLOATING_PROVIDERS) {
    if (provider.id === 'custom') {
      continue;
    }
    const presetUrl = normalizeForMatch(provider.baseUrl);
    const presetHost = /^https?:\/\/([^/]+)/.exec(presetUrl)?.[1];
    const cleanHost = /^https?:\/\/([^/]+)/.exec(clean)?.[1];
    if (presetHost && cleanHost && presetHost === cleanHost) {
      return provider.id;
    }
  }
  if (/:11434(\/|$)/.test(clean)) {
    return 'ollama';
  }
  if (/:1234(\/|$)/.test(clean)) {
    return 'lmstudio';
  }
  return 'custom';
}

export function providerNameForBaseUrl(baseUrl: string): string {
  return getProviderPreset(findProviderByBaseUrl(baseUrl)).name;
}

/** Preset that best matches a protocol when the host is unknown. */
export function protocolForPreset(id: string): FloatingProtocol {
  return getProviderPreset(id).protocol;
}
