import {
  CAPABILITY_STORAGE_KEY,
  capabilityChips,
  detectModelCapabilities,
  loadCapabilityOverrides,
  normalizeCapabilityOverrides,
  resolveModelCapabilities,
  saveCapabilityOverrides,
  toggleCapability,
} from '../../src/floating/modelCapabilities';
import { parseModelList } from '../../src/floating/providerEndpoint';

describe('model capability detection', () => {
  test('reads supported_parameters and input_modalities from /models JSON', () => {
    const models = parseModelList({
      data: [
        {
          id: 'vendor/omni-1',
          supported_parameters: ['tools', 'tool_choice', 'reasoning'],
          architecture: { input_modalities: ['text', 'image'] },
        },
      ],
    });
    const model = models[0];
    expect(model.tools).toBe(true);
    expect(model.reasoning).toBe(true);
    expect(model.vision).toBe(true);
    expect(detectModelCapabilities(model)).toEqual({
      images: true,
      reasoning: true,
      tools: true,
    });
  });

  test('falls back to model id hints', () => {
    expect(detectModelCapabilities({ id: 'deepseek-r1' })).toMatchObject({
      reasoning: true,
    });
    expect(detectModelCapabilities({ id: 'qwen2.5-vl-7b' })).toMatchObject({
      images: true,
    });
    expect(detectModelCapabilities({ id: 'hermes-3-8b' })).toMatchObject({
      tools: true,
    });
    expect(detectModelCapabilities({ id: 'plain-model' })).toEqual({
      images: false,
      reasoning: false,
      tools: false,
    });
  });

  test('manual toggles override detection and are saved', async () => {
    const model = { id: 'mystery-model', reasoning: true };
    let overrides = toggleCapability({}, model, 'images');
    expect(resolveModelCapabilities(model, overrides)).toEqual({
      images: true,
      reasoning: true,
      tools: false,
    });
    // Toggle the detected reasoning badge off, then on again.
    overrides = toggleCapability(overrides, model, 'reasoning');
    expect(resolveModelCapabilities(model, overrides).reasoning).toBe(false);
    expect(capabilityChips(model, overrides)).toEqual([
      { id: 'images', label: 'Images', active: true },
      { id: 'reasoning', label: 'Reasoning', active: false },
      { id: 'tools', label: 'Tools', active: false },
    ]);
    overrides = toggleCapability(overrides, model, 'reasoning');
    expect(resolveModelCapabilities(model, overrides).reasoning).toBe(true);

    const saved: Record<string, string> = {};
    const storage = {
      read: async (key: string) => saved[key] ?? null,
      write: async (key: string, value: string) => {
        saved[key] = value;
      },
    };
    await saveCapabilityOverrides(overrides, storage);
    expect(saved[CAPABILITY_STORAGE_KEY]).toContain('mystery-model');
    await expect(loadCapabilityOverrides(storage)).resolves.toEqual(overrides);
  });

  test('normalizes broken saved overrides', () => {
    expect(normalizeCapabilityOverrides(null)).toEqual({});
    expect(
      normalizeCapabilityOverrides({
        'm-1': { images: true, tools: 'yes', reasoning: false },
        '': { images: true },
      }),
    ).toEqual({ 'm-1': { images: true, reasoning: false } });
  });

  test('a storage read error returns no overrides', async () => {
    await expect(
      loadCapabilityOverrides({
        read: async () => {
          throw new Error('nope');
        },
        write: async () => undefined,
      }),
    ).resolves.toEqual({});
  });
});
