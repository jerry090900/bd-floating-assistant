import {
  PET_STATES,
  PET_STATE_SHEETS,
  detectSheetGrid,
  isValidPetSlug,
  parsePngHeader,
  petPackExportEntries,
  petPackLayout,
  resolveStateSheet,
  slugifyPetName,
  validatePackJson,
  validateSheetPng,
} from '../../src/pets/petPackTypes';

function pngBytes(width: number, height: number, extra = 0): Uint8Array {
  const bytes = new Uint8Array(33 + extra);
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].forEach((value, index) => {
    bytes[index] = value;
  });
  bytes[11] = 13;
  'IHDR'.split('').forEach((char, index) => {
    bytes[12 + index] = char.charCodeAt(0);
  });
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  bytes[24] = 8;
  bytes[25] = 6;
  return bytes;
}

function devigLikePackJson(): Record<string, unknown> {
  return {
    name: 'DeviG',
    id: 'devig',
    version: '1.2',
    fps: 12,
    states: {
      idle: {file: 'idle_sheet.png', frames: 8, columns: 8, rows: 1},
      thinking: {file: 'thinking_sheet.png', frames: 6, columns: 6},
      working: 'working_sheet.png',
    },
  };
}

describe('pet pack validation', () => {
  test('accepts a devig-style pack.json and normalizes states', () => {
    const result = validatePackJson(devigLikePackJson());
    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }
    expect(result.manifest.id).toBe('devig');
    expect(result.manifest.name).toBe('DeviG');
    expect(result.manifest.fps).toBe(12);
    expect(result.manifest.states.idle).toMatchObject({
      file: 'idle_sheet.png',
      frames: 8,
      columns: 8,
      rows: 1,
      fps: 12,
    });
    expect(result.manifest.states.working).toMatchObject({
      file: 'working_sheet.png',
      frames: 1,
      columns: 1,
      rows: 1,
    });
    expect(result.manifest.states.dance).toBeUndefined();
  });

  test('accepts the loose top-level sheet map layout', () => {
    const result = validatePackJson({
      title: 'DeviG',
      frameRate: 10,
      idle: {sheet: 'idle_sheet.png', frameCount: 4, cols: 4, frameWidth: 64, frameHeight: 64},
      wave: 'wave_sheet.png',
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.states.idle?.frameWidth).toBe(64);
      expect(result.manifest.states.wave?.file).toBe('wave_sheet.png');
    }
  });

  test('rejects a non-object, missing idle, unsafe file or bad frame grid', () => {
    expect(validatePackJson(null).ok).toBe(false);
    expect(validatePackJson([]).ok).toBe(false);
    expect(validatePackJson({name: 'Pet', states: {wave: 'wave_sheet.png'}}).ok).toBe(false);
    const unsafe = validatePackJson({
      name: 'Pet',
      states: {idle: {file: '../evil.png'}},
    });
    expect(unsafe.ok).toBe(false);
    if (!unsafe.ok) {
      expect(unsafe.errors.join(' ')).toContain('safe .png');
    }
    const tooMany = validatePackJson({
      name: 'Pet',
      states: {idle: {file: 'idle_sheet.png', frames: 9, columns: 2, rows: 2}},
    });
    expect(tooMany.ok).toBe(false);
  });

  test('clamps FPS and makes safe slugs', () => {
    const result = validatePackJson({
      name: 'Devi G ✨',
      fps: 999,
      states: {idle: 'idle_sheet.png'},
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.manifest.fps).toBe(30);
      expect(result.manifest.id).toBe('devi-g');
    }
    expect(slugifyPetName('  DéviG  ')).toBe('devig');
    expect(slugifyPetName('123')).toBe('pet-123');
    expect(slugifyPetName('***')).toBe('pet');
    expect(isValidPetSlug('devig')).toBe(true);
    expect(isValidPetSlug('../x')).toBe(false);
  });
});

describe('state fallback resolution', () => {
  const parsed = validatePackJson(devigLikePackJson());
  const manifest = parsed.ok ? parsed.manifest : null;

  test('uses the direct sheet when it exists', () => {
    expect(manifest).not.toBeNull();
    const resolved = resolveStateSheet(manifest!, 'thinking');
    expect(resolved?.state).toBe('thinking');
    expect(resolved?.usedFallback).toBe(false);
    expect(resolved?.sheet.file).toBe('thinking_sheet.png');
  });

  test('falls back to idle_sheet.png for every missing state', () => {
    expect(manifest).not.toBeNull();
    const missing = PET_STATES.filter(state => state !== 'idle' && !manifest!.states[state]);
    expect(missing.length).toBe(9);
    for (const state of missing) {
      const resolved = resolveStateSheet(manifest!, state);
      expect(resolved).toMatchObject({state: 'idle', usedFallback: true});
      expect(resolved?.sheet.file).toBe('idle_sheet.png');
    }
  });

  test('unknown state names use idle and a pack without idle resolves to null', () => {
    expect(manifest).not.toBeNull();
    expect(resolveStateSheet(manifest!, 'unknown')).toMatchObject({
      state: 'idle',
      usedFallback: true,
    });
    const broken = {...manifest!, states: {...manifest!.states}};
    delete broken.states.idle;
    expect(resolveStateSheet(broken, 'idle')).toBeNull();
  });
});

describe('PNG headers and sheet grid', () => {
  test('parses the PNG signature and IHDR dimensions', () => {
    expect(parsePngHeader(pngBytes(512, 64))).toEqual({
      width: 512,
      height: 64,
      bitDepth: 8,
      colorType: 6,
    });
    expect(parsePngHeader(new Uint8Array([1, 2, 3]))).toBeNull();
    const bad = pngBytes(64, 64);
    bad[1] = 0;
    expect(parsePngHeader(bad)).toBeNull();
  });

  test('detects a horizontal strip, a vertical strip and an explicit grid', () => {
    expect(detectSheetGrid(640, 64)).toEqual({
      ok: true,
      grid: {columns: 10, rows: 1, frames: 10, frameWidth: 64, frameHeight: 64},
    });
    expect(detectSheetGrid(64, 256)).toEqual({
      ok: true,
      grid: {columns: 1, rows: 4, frames: 4, frameWidth: 64, frameHeight: 64},
    });
    expect(detectSheetGrid(128, 128)).toEqual({
      ok: true,
      grid: {columns: 1, rows: 1, frames: 1, frameWidth: 128, frameHeight: 128},
    });
    const explicit = detectSheetGrid(256, 128, 2, 2);
    expect(explicit).toEqual({
      ok: true,
      grid: {columns: 2, rows: 2, frames: 4, frameWidth: 128, frameHeight: 64},
    });
  });

  test('rejects a sheet that does not divide into frames', () => {
    expect(detectSheetGrid(100, 64).ok).toBe(false);
    expect(detectSheetGrid(100, 64, 3).ok).toBe(false);
    expect(detectSheetGrid(0, 64).ok).toBe(false);
  });

  test('validates sheet PNG bytes against the manifest grid', () => {
    expect(
      validateSheetPng(pngBytes(512, 64), {columns: 8, rows: 1, frames: 8}),
    ).toBeNull();
    expect(
      validateSheetPng(pngBytes(512, 64), {columns: 7, rows: 1}),
    ).toContain('whole frames');
    expect(
      validateSheetPng(pngBytes(512, 64), {columns: 8, rows: 1, frameWidth: 32}),
    ).toContain('frameWidth');
    expect(validateSheetPng(new Uint8Array([1, 2, 3]), {columns: 1, rows: 1})).toContain(
      'valid PNG',
    );
    expect(
      validateSheetPng(pngBytes(9000, 64), {columns: 1, rows: 1}),
    ).toContain('8192');
  });

  test('export layout matches the devig-v1.2-best.zip structure', () => {
    const entries = petPackExportEntries('DeviG');
    expect(entries).toHaveLength(15);
    expect(entries[0]).toBe('pets/devig/pack/pack.json');
    expect(entries).toContain('pets/devig/store.json');
    expect(entries).toContain('pets/devig/README.md');
    for (const state of PET_STATES) {
      expect(entries).toContain(
        `pets/devig/pack/${PET_STATE_SHEETS[state]}`,
      );
    }
    expect(petPackLayout('devig').sheets.tapLeft).toBe(
      'pets/devig/pack/tapLeft_sheet.png',
    );
    expect(petPackLayout('devig').sheets.tapRight).toBe(
      'pets/devig/pack/tapRight_sheet.png',
    );
  });
});
