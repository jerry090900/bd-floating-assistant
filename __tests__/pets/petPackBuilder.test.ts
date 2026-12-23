import {
  buildPackJson,
  buildReadme,
  buildStoreJson,
  petPackExportEntries,
  PET_STATES,
  validatePackJson,
  validateSheetPng,
} from '../../src/pets/petPackTypes';
import {
  previewStudioManifest,
  type PetStudioDraft,
  type StudioPng,
} from '../../src/pets/petPackManager';

function png(
  id: string,
  width: number,
  height: number,
): StudioPng {
  return {
    id,
    name: `${id}.png`,
    path: `/data/user/0/com.bdfloating/cache/pet_studio/${id}.png`,
    width,
    height,
    bytes: 2048,
  };
}

function pngHeader(width: number, height: number): Uint8Array {
  const bytes = new Uint8Array(33);
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].forEach((value, index) => {
    bytes[index] = value;
  });
  'IHDR'.split('').forEach((char, index) => {
    bytes[12 + index] = char.charCodeAt(0);
  });
  const view = new DataView(bytes.buffer);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

describe('studio manifest generation and sheet stitching plan', () => {
  test('a pre-made strip PNG detects its frames and columns', () => {
    const draft: PetStudioDraft = {
      name: 'DeviG',
      fps: 10,
      states: {
        idle: {kind: 'sheet', image: png('idle', 640, 64)},
        wave: {kind: 'sheet', image: png('wave', 256, 64), columns: 4},
      },
    };
    const preview = previewStudioManifest(draft);
    expect(preview.ok).toBe(true);
    if (!preview.ok) {
      return;
    }
    expect(preview.manifest.id).toBe('devig');
    expect(preview.manifest.states.idle).toMatchObject({
      file: 'idle_sheet.png',
      frames: 10,
      columns: 10,
      rows: 1,
      frameWidth: 64,
      frameHeight: 64,
      fps: 10,
    });
    expect(preview.request.states.idle).toEqual({
      mode: 'sheet',
      path: '/data/user/0/com.bdfloating/cache/pet_studio/idle.png',
      columns: 10,
      rows: 1,
    });
    expect(preview.request.states.wave).toEqual({
      mode: 'sheet',
      path: '/data/user/0/com.bdfloating/cache/pet_studio/wave.png',
      columns: 4,
      rows: 1,
    });
  });

  test('individual frames stitch into one row-major sheet request', () => {
    const frames = [
      png('f1', 128, 128),
      png('f2', 128, 128),
      png('f3', 128, 128),
    ];
    const draft: PetStudioDraft = {
      name: 'DeviG',
      fps: 12,
      states: {
        idle: {kind: 'frames', images: frames, columns: 2},
      },
    };
    const preview = previewStudioManifest(draft);
    expect(preview.ok).toBe(true);
    if (!preview.ok) {
      return;
    }
    expect(preview.manifest.states.idle).toMatchObject({
      frames: 3,
      columns: 2,
      rows: 2,
      frameWidth: 128,
      frameHeight: 128,
      fps: 12,
    });
    const idleRequest = preview.request.states.idle;
    expect(idleRequest?.mode).toBe('frames');
    expect(idleRequest?.paths).toEqual(frames.map(item => item.path));
    expect(idleRequest?.columns).toBe(2);
    // The manifest still validates after a JSON round trip.
    const validated = validatePackJson(JSON.parse(JSON.stringify(preview.manifest)));
    expect(validated.ok).toBe(true);
  });

  test('frame PNGs larger than 256 px are capped to 256 px cells', () => {
    const draft: PetStudioDraft = {
      name: 'Big',
      states: {
        idle: {kind: 'frames', images: [png('a', 512, 512), png('b', 512, 512)]},
      },
    };
    const preview = previewStudioManifest(draft);
    expect(preview.ok).toBe(true);
    if (preview.ok) {
      expect(preview.manifest.states.idle?.frameWidth).toBe(256);
      expect(preview.manifest.states.idle?.frameHeight).toBe(256);
    }
  });

  test('every unpicked state falls back to idle_sheet.png with all 12 sheets', () => {
    const preview = previewStudioManifest({
      name: 'DeviG',
      states: {idle: {kind: 'sheet', image: png('idle', 320, 64)}},
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) {
      return;
    }
    for (const state of PET_STATES) {
      const entry = preview.manifest.states[state];
      expect(entry).toBeDefined();
      expect(entry?.file).toBe(
        state === 'idle'
          ? 'idle_sheet.png'
          : state.replace(/[A-Z]/g, letter => letter).concat('_sheet.png'),
      );
      if (state !== 'idle') {
        expect(entry).toMatchObject({
          frames: 5,
          columns: 5,
          fallbackOf: 'idle',
        });
      }
    }
    expect(preview.request.states.wave).toBeUndefined();
    expect(petPackExportEntries(preview.manifest.id)).toHaveLength(15);
  });

  test('missing idle, empty name or missing frames return readable errors', () => {
    expect(
      previewStudioManifest({
        name: 'DeviG',
        states: {wave: {kind: 'sheet', image: png('w', 64, 64)}},
      }),
    ).toEqual({ok: false, error: 'Add an idle sheet or frames for the idle state.'});
    expect(
      previewStudioManifest({name: '  ', states: {idle: {kind: 'sheet', image: png('i', 64, 64)}}}),
    ).toEqual({ok: false, error: 'Enter a pet name first.'});
    expect(
      previewStudioManifest({
        name: 'DeviG',
        states: {idle: {kind: 'frames', images: []}},
      }),
    ).toEqual({ok: false, error: 'Pick at least one frame PNG for idle.'});
  });
});

describe('generated pack files match devig-v1.2-best.zip', () => {
  test('buildPackJson writes pack.json, store.json, README.md and all 12 sheets', () => {
    const manifest = buildPackJson({
      name: 'DeviG',
      fps: 10,
      states: {
        idle: {columns: 8, rows: 1, frames: 8, frameWidth: 64, frameHeight: 64},
        thinking: {columns: 4, rows: 1, frames: 4, frameWidth: 64, frameHeight: 64},
      },
    });
    expect(manifest.id).toBe('devig');
    expect(manifest.fallback).toBe('idle');
    expect(Object.keys(manifest.states)).toHaveLength(12);
    expect(manifest.states.dance).toMatchObject({
      file: 'dance_sheet.png',
      fallbackOf: 'idle',
      columns: 8,
    });

    // JSON round trip stays valid for the native importer.
    const reparsed = validatePackJson(JSON.parse(JSON.stringify(manifest)));
    expect(reparsed.ok).toBe(true);

    const store = buildStoreJson({
      slug: manifest.id,
      name: manifest.name,
      bonding: {taps: 7, answers: 2, streak: 3, lastActiveDay: '2026-12-23'},
      updatedAt: '2026-12-23T10:00:00.000Z',
    });
    expect(store).toMatchObject({
      schema: 'bd-pet-store/v1',
      id: 'devig',
      name: 'DeviG',
      bonding: {taps: 7, answers: 2, streak: 3, lastActiveDay: '2026-12-23'},
    });

    const readme = buildReadme(manifest);
    expect(readme).toContain('# DeviG — Pet Pack');
    expect(readme).toContain('idle_sheet.png');
    expect(readme).toContain('tapLeft_sheet.png');
    expect(readme).toContain('store.json');

    const entries = petPackExportEntries(manifest.id);
    expect(entries).toEqual([
      'pets/devig/pack/pack.json',
      'pets/devig/pack/idle_sheet.png',
      'pets/devig/pack/thinking_sheet.png',
      'pets/devig/pack/working_sheet.png',
      'pets/devig/pack/attention_sheet.png',
      'pets/devig/pack/notification_sheet.png',
      'pets/devig/pack/dance_sheet.png',
      'pets/devig/pack/wave_sheet.png',
      'pets/devig/pack/special_sheet.png',
      'pets/devig/pack/tapLeft_sheet.png',
      'pets/devig/pack/tapRight_sheet.png',
      'pets/devig/pack/sleep_sheet.png',
      'pets/devig/pack/error_sheet.png',
      'pets/devig/store.json',
      'pets/devig/README.md',
    ]);
  });

  test('a stitched sheet of N frames validates against the grid', () => {
    const frames = 5;
    const cell = 64;
    const sheet = pngHeader(frames * cell, cell);
    expect(
      validateSheetPng(sheet, {columns: frames, rows: 1, frames, frameWidth: cell, frameHeight: cell}),
    ).toBeNull();
  });
});
