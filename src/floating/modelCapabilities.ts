/**
 * Per-model capability badges for "Choose a model".
 *
 * Detection uses the `/models` JSON metadata (`supported_parameters`,
 * `capabilities`, `input_modalities`, `architecture.input_modalities`) plus a
 * short set of model-ID hints. The user can tap a badge to override the
 * result; overrides are saved on the phone and win over detection.
 *
 * Pure TypeScript only (no React Native imports) so Jest can test it.
 * Kotlin side: the card only shows the model label, so nothing to mirror.
 */

import type { DiscoveredModelInfo } from './providerEndpoint';

export type ModelCapabilityId = 'images' | 'reasoning' | 'tools';

export interface ModelCapabilities {
  images: boolean;
  reasoning: boolean;
  tools: boolean;
}

/** Explicit user choices, per model id. Only set keys override detection. */
export type CapabilityOverrides = Record<string, Partial<ModelCapabilities>>;

export const MODEL_CAPABILITY_IDS: readonly ModelCapabilityId[] = [
  'images',
  'reasoning',
  'tools',
];

export const MODEL_CAPABILITY_LABELS: Record<ModelCapabilityId, string> = {
  images: 'Images',
  reasoning: 'Reasoning',
  tools: 'Tools',
};

export const CAPABILITY_STORAGE_KEY = 'bd.floating.capabilities.v1';

const REASONING_HINTS: readonly RegExp[] = [
  /reason/i,
  /thinking/i,
  /(^|[/:_.-])r1([/:_.-]|$)/i,
  /(^|[/:_.-])o[134](-|$|\/)/i,
  /savant/i,
  /qwq/i,
  /magistral/i,
  /deepseek-r1/i,
];

const TOOL_HINTS: readonly RegExp[] = [
  /tool/i,
  /function[-_]?call/i,
  /hermes/i,
  /firefunction/i,
];

const IMAGE_HINTS: readonly RegExp[] = [
  /vision/i,
  /(^|[/:_.-])vl([/:_.-]|$)/i,
  /-vl\b/i,
  /4o/i,
  /gemini/i,
  /claude-3/i,
  /claude-4/i,
  /gpt-4\.1/i,
  /llava/i,
  /pixtral/i,
  /qwen2(\.5)?-vl/i,
  /omni/i,
];

function matchesAny(text: string, patterns: readonly RegExp[]): boolean {
  return patterns.some(pattern => pattern.test(text));
}

/**
 * Read the capability metadata kept by `parseModelList`. Older cached entries
 * have no `reasoning` / `tools` keys, so the ID hints fill the gap.
 */
export function detectModelCapabilities(
  model: Pick<DiscoveredModelInfo, 'id' | 'label' | 'vision' | 'reasoning' | 'tools'>,
): ModelCapabilities {
  const text = `${model.id ?? ''} ${model.label ?? ''}`.toLowerCase();
  return {
    images: model.vision === true || matchesAny(text, IMAGE_HINTS),
    reasoning: model.reasoning === true || matchesAny(text, REASONING_HINTS),
    tools: model.tools === true || matchesAny(text, TOOL_HINTS),
  };
}

/** Keep only known keys with boolean values. */
export function normalizeCapabilityOverrides(
  input: unknown,
): CapabilityOverrides {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const result: CapabilityOverrides = {};
  for (const [modelId, value] of Object.entries(
    input as Record<string, unknown>,
  )) {
    const id = modelId.trim();
    if (!id || !value || typeof value !== 'object' || Array.isArray(value)) {
      continue;
    }
    const record = value as Record<string, unknown>;
    const next: Partial<ModelCapabilities> = {};
    for (const capability of MODEL_CAPABILITY_IDS) {
      if (typeof record[capability] === 'boolean') {
        next[capability] = record[capability] as boolean;
      }
    }
    if (Object.keys(next).length > 0) {
      result[id] = next;
    }
  }
  return result;
}

/** Detection plus any saved manual override. */
export function resolveModelCapabilities(
  model: Pick<DiscoveredModelInfo, 'id' | 'label' | 'vision' | 'reasoning' | 'tools'>,
  overrides: CapabilityOverrides = {},
): ModelCapabilities {
  const detected = detectModelCapabilities(model);
  const override = overrides[model.id];
  if (!override) {
    return detected;
  }
  return {
    images: override.images ?? detected.images,
    reasoning: override.reasoning ?? detected.reasoning,
    tools: override.tools ?? detected.tools,
  };
}

/** Flip one badge for one model and keep the other badges as they are. */
export function toggleCapability(
  overrides: CapabilityOverrides,
  model: Pick<DiscoveredModelInfo, 'id' | 'label' | 'vision' | 'reasoning' | 'tools'>,
  capability: ModelCapabilityId,
): CapabilityOverrides {
  if (!model.id) {
    return overrides;
  }
  const resolved = resolveModelCapabilities(model, overrides);
  return {
    ...overrides,
    [model.id]: {
      ...overrides[model.id],
      [capability]: !resolved[capability],
    },
  };
}

export interface CapabilityChip {
  id: ModelCapabilityId;
  label: string;
  active: boolean;
}

/** Compact badges for one model row: `Images`, `Reasoning`, `Tools`. */
export function capabilityChips(
  model: Pick<DiscoveredModelInfo, 'id' | 'label' | 'vision' | 'reasoning' | 'tools'>,
  overrides: CapabilityOverrides = {},
): CapabilityChip[] {
  const resolved = resolveModelCapabilities(model, overrides);
  return MODEL_CAPABILITY_IDS.map(id => ({
    id,
    label: MODEL_CAPABILITY_LABELS[id],
    active: resolved[id],
  }));
}

export type CapabilityStorage = {
  read(key: string): Promise<string | null>;
  write(key: string, value: string): Promise<void>;
};

export async function loadCapabilityOverrides(
  storage: CapabilityStorage,
): Promise<CapabilityOverrides> {
  try {
    const raw = await storage.read(CAPABILITY_STORAGE_KEY);
    if (!raw) {
      return {};
    }
    return normalizeCapabilityOverrides(JSON.parse(raw));
  } catch {
    return {};
  }
}

export async function saveCapabilityOverrides(
  overrides: CapabilityOverrides,
  storage: CapabilityStorage,
): Promise<CapabilityOverrides> {
  const clean = normalizeCapabilityOverrides(overrides);
  try {
    await storage.write(CAPABILITY_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Keep the in-memory value even when the write fails.
  }
  return clean;
}
