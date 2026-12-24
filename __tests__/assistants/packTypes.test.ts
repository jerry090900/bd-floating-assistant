import {
  ASSISTANT_DEFAULT_ID,
  ASSISTANT_DEFAULT_NAME,
  ASSISTANT_STATES,
  assistantPackExportEntries,
  assistantPackLayout,
  buildPackJson,
  detectPackRoot,
  detectSheetGrid,
  isIgnoredZipEntry,
  resolveStateSheet,
  validatePackJson,
  type AssistantPackManifest,
} from '../../src/assistants/types';
import {DEFAULT_ASSISTANT, DEFAULT_ASSISTANT_HEADER} from '../../src/assistants/defaults';

/** Minimal Rem-style pack.json with one sheet per state. */
function remLikePack(frames: {idle: number; thinking: number; dance: number}) {
  return {
    schema: 'bd-assistant-pack/v1',
    id: 'rem',
    name: 'Rem',
    version: '1.0',
    fps: 6,
    frameWidth: 256,
    frameHeight: 256,
    states: {
      idle: {file: 'idle_sheet.png', frames: frames.idle, columns: frames.idle, rows: 1, fps: 6},
      thinking: {
        file: 'thinking_sheet.png',
        frames: frames.thinking,
        columns: frames.thinking,
        rows: 1,
        fps: 6,
      },
      dance: {file: 'dance_sheet.png', frames: frames.dance, columns: 10, rows: 2, fps: 6},
    },
  };
}

describe('assistant pack schema', () => {
  test('Rem is the bundled default assistant', () => {
    expect(ASSISTANT_DEFAULT_ID).toBe('rem');
    expect(ASSISTANT_DEFAULT_NAME).toBe('Rem');
    expect(DEFAULT_ASSISTANT.id).toBe('rem');
    expect(DEFAULT_ASSISTANT.name).toBe('Rem');
    expect(DEFAULT_ASSISTANT.fps).toBe(6);
    expect(DEFAULT_ASSISTANT.framePx).toBe(256);
    expect(DEFAULT_ASSISTANT_HEADER).toBe('Rem');
    expect(ASSISTANT_STATES).toHaveLength(12);
  });

  test('accepts the 9, 10 and 20 frame Rem sheets', () => {
    const result = validatePackJson(remLikePack({idle: 10, thinking: 10, dance: 20}));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.manifest.id).toBe('rem');
    expect(result.manifest.name).toBe('Rem');
    expect(result.manifest.states.idle?.frames).toBe(10);
    expect(result.manifest.states.dance?.frames).toBe(20);
    expect(result.manifest.states.dance?.columns).toBe(10);
    expect(result.manifest.states.dance?.rows).toBe(2);

    const taps = validatePackJson({
      name: 'Rem',
      fps: 6,
      states: {
        idle: {file: 'idle_sheet.png', frames: 10},
        tapLeft: {file: 'tapLeft_sheet.png', frames: 9},
        tapRight: {file: 'tapRight_sheet.png', frames: 9},
      },
    });
    expect(taps.ok).toBe(true);
    if (taps.ok) {
      expect(taps.manifest.states.tapLeft?.frames).toBe(9);
      expect(taps.manifest.states.tapRight?.frames).toBe(9);
    }
  });

  test('rejects a pack with no idle sheet', () => {
    const result = validatePackJson({
      name: 'Broken',
      states: {thinking: {file: 'thinking_sheet.png', frames: 10}},
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(' ')).toContain('idle');
    }
  });

  test('rejects a state with more frames than its grid', () => {
    const result = validatePackJson({
      name: 'Rem',
      states: {
        idle: {file: 'idle_sheet.png', frames: 10},
        dance: {file: 'dance_sheet.png', frames: 30, columns: 10, rows: 2},
      },
    });
    expect(result.ok).toBe(false);
  });

  test('reads the grid from the PNG size when pack.json has none', () => {
    const result = validatePackJson(
      {
        name: 'Custom',
        states: {idle: {file: 'idle_sheet.png'}},
      },
      {pngSizes: {'idle_sheet.png': {width: 2560, height: 256}}},
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.states.idle?.columns).toBe(10);
      expect(result.manifest.states.idle?.frames).toBe(10);
    }
  });

  test('a missing state falls back to the idle sheet', () => {
    const result = validatePackJson(remLikePack({idle: 10, thinking: 10, dance: 20}));
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    const manifest: AssistantPackManifest = result.manifest;
    expect(resolveStateSheet(manifest, 'wave')?.usedFallback).toBe(true);
    expect(resolveStateSheet(manifest, 'idle')?.usedFallback).toBe(false);
    expect(resolveStateSheet(manifest, 'dance')?.sheet.file).toBe('dance_sheet.png');
  });

  test('detects a horizontal strip and a square still', () => {
    expect(detectSheetGrid(2560, 256)).toEqual({
      ok: true,
      grid: {columns: 10, rows: 1, frames: 10, frameWidth: 256, frameHeight: 256},
    });
    expect(detectSheetGrid(256, 256)).toMatchObject({ok: true});
    expect(detectSheetGrid(300, 200).ok).toBe(false);
  });

  test('builds a manifest with the 12 canonical sheet names', () => {
    const manifest = buildPackJson({
      name: 'Rem',
      fps: 6,
      states: {idle: {columns: 10, rows: 1, frames: 10, frameWidth: 256, frameHeight: 256}},
    });
    expect(Object.keys(manifest.states)).toHaveLength(12);
    expect(manifest.states.wave?.file).toBe('wave_sheet.png');
    expect(manifest.states.wave?.fallbackOf).toBe('idle');
    const entries = assistantPackExportEntries('rem');
    expect(entries).toContain('assistants/rem/pack/pack.json');
    expect(entries).toContain('assistants/rem/pack/tapLeft_sheet.png');
    expect(entries).toContain('assistants/rem/store.json');
    expect(assistantPackLayout('rem').packDir).toBe('assistants/rem/pack');
  });
});

describe('zip layout detection', () => {
  test('finds pack.json at the zip root', () => {
    expect(
      detectPackRoot(['pack.json', 'idle_sheet.png', 'dance_sheet.png']),
    ).toBe('');
  });

  test('finds pack.json inside a pack/ folder', () => {
    expect(detectPackRoot(['pack/pack.json', 'pack/idle_sheet.png'])).toBe('pack');
    expect(
      detectPackRoot(['my-assistant/pack/pack.json', 'my-assistant/pack/idle_sheet.png']),
    ).toBe('my-assistant/pack');
  });

  test('finds the exported library layouts', () => {
    expect(
      detectPackRoot([
        'assistants/rem/pack/pack.json',
        'assistants/rem/pack/idle_sheet.png',
        'assistants/rem/store.json',
      ]),
    ).toBe('assistants/rem/pack');
    expect(
      detectPackRoot(['pets/old/pack/pack.json', 'pets/old/pack/idle_sheet.png']),
    ).toBe('pets/old/pack');
  });

  test('ignores macOS helper files', () => {
    expect(isIgnoredZipEntry('__MACOSX/rem/._pack.json')).toBe(true);
    expect(isIgnoredZipEntry('assistants/rem/.DS_Store')).toBe(true);
    expect(isIgnoredZipEntry('assistants/rem/pack/pack.json')).toBe(false);
    expect(
      detectPackRoot([
        '__MACOSX/assistants/rem/pack/._pack.json',
        'assistants/rem/pack/pack.json',
        'assistants/rem/pack/idle_sheet.png',
      ]),
    ).toBe('assistants/rem/pack');
  });

  test('returns null when there is no pack.json', () => {
    expect(detectPackRoot(['idle_sheet.png', 'README.md'])).toBeNull();
  });
});
