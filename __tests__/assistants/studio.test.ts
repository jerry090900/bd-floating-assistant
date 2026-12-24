import {
  STUDIO_INITIAL_PANEL,
  describeStateSource,
  previewStudioManifest,
  studioPanelAfterAction,
  type StudioPng,
} from '../../src/assistants/studio';
import {ASSISTANT_STATES} from '../../src/assistants/types';

function png(overrides: Partial<StudioPng> = {}): StudioPng {
  return {
    id: 'png-1',
    name: 'idle_sheet.png',
    path: '/data/cache/assistant_studio/png-1.png',
    width: 2560,
    height: 256,
    bytes: 500_000,
    ...overrides,
  };
}

describe('Assistant Studio panels', () => {
  test('the PNG creator stays closed until + Add Assistant', () => {
    expect(STUDIO_INITIAL_PANEL).toBe('home');
    expect(studioPanelAfterAction('import-zip')).toBe('home');
    expect(studioPanelAfterAction('close')).toBe('home');
    expect(studioPanelAfterAction('create-pngs')).toBe('creator');
  });
});

describe('Assistant Studio preview', () => {
  test('needs an idle image before it can save', () => {
    const preview = previewStudioManifest({name: 'Rem', states: {}});
    expect(preview.ok).toBe(false);
    if (!preview.ok) {
      expect(preview.error).toContain('idle');
    }
  });

  test('needs a name', () => {
    const preview = previewStudioManifest({
      name: '   ',
      states: {idle: {kind: 'sheet', image: png()}},
    });
    expect(preview.ok).toBe(false);
  });

  test('builds the manifest from one Idle sheet and falls back for the rest', () => {
    const preview = previewStudioManifest({
      name: 'Rem Studio',
      fps: 6,
      states: {idle: {kind: 'sheet', image: png()}},
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) {
      return;
    }
    expect(preview.manifest.id).toBe('rem-studio');
    expect(preview.manifest.fps).toBe(6);
    expect(preview.manifest.states.idle?.frames).toBe(10);
    expect(preview.manifest.states.dance?.fallbackOf).toBe('idle');
    expect(Object.keys(preview.manifest.states)).toHaveLength(ASSISTANT_STATES.length);
    expect(preview.request.states.idle).toEqual({
      mode: 'sheet',
      path: '/data/cache/assistant_studio/png-1.png',
      columns: 10,
      rows: 1,
    });
  });

  test('stitches several frame PNGs into one sheet', () => {
    const frames = Array.from({length: 6}, (_, index) =>
      png({id: `frame-${index}`, name: `frame-${index}.png`, width: 128, height: 128}),
    );
    const preview = previewStudioManifest({
      name: 'Tap helper',
      states: {
        idle: {kind: 'sheet', image: png()},
        tapLeft: {kind: 'frames', images: frames, columns: 3},
      },
    });
    expect(preview.ok).toBe(true);
    if (!preview.ok) {
      return;
    }
    expect(preview.manifest.states.tapLeft?.frames).toBe(6);
    expect(preview.manifest.states.tapLeft?.columns).toBe(3);
    expect(preview.manifest.states.tapLeft?.rows).toBe(2);
    expect(preview.request.states.tapLeft?.mode).toBe('frames');
    expect(preview.request.states.tapLeft?.paths).toHaveLength(6);
  });

  test('clamps the fps and rejects a sheet with no whole frames', () => {
    const fast = previewStudioManifest({
      name: 'Rem',
      fps: 900,
      states: {idle: {kind: 'sheet', image: png()}},
    });
    expect(fast.ok).toBe(true);
    if (fast.ok) {
      expect(fast.manifest.fps).toBe(30);
    }
    const broken = previewStudioManifest({
      name: 'Rem',
      states: {idle: {kind: 'sheet', image: png({width: 300, height: 200})}},
    });
    expect(broken.ok).toBe(false);
  });

  test('describes each state row', () => {
    expect(describeStateSource(undefined)).toBe('Uses the Idle image');
    expect(
      describeStateSource({kind: 'sheet', image: png({width: 2560, height: 256})}),
    ).toContain('2560x256');
    expect(
      describeStateSource({
        kind: 'frames',
        images: [png(), png({id: 'b'})],
      }),
    ).toContain('2 images');
  });
});
