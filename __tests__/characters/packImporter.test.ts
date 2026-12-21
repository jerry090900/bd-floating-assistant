import {
  importCharacterPack,
  isSafePackPath,
  manifestFromSingleImage,
  validateCharacterManifest,
  type CharacterManifest,
} from '../../src/characters';
import { utf8Encode } from '../../src/characters/packImporter';

const encoder = { encode: utf8Encode };

interface ZipEntry {
  name: string;
  data: Uint8Array;
  method: number;
}

/** Build a ZIP with no compression (method 0) for the tests. */
function buildZip(entries: ZipEntry[]): Uint8Array {
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const entry of entries) {
    const name = encoder.encode(entry.name);
    const local = new Uint8Array(30 + name.length + entry.data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, entry.method, true);
    lv.setUint32(18, entry.data.length, true);
    lv.setUint32(22, entry.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(entry.data, 30 + name.length);
    locals.push(local);

    const cd = new Uint8Array(46 + name.length);
    const cv = new DataView(cd.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, entry.method, true);
    cv.setUint32(20, entry.data.length, true);
    cv.setUint32(24, entry.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cd.set(name, 46);
    central.push(cd);
    offset += local.length;
  }
  const cdSize = central.reduce((sum, part) => sum + part.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + end.length);
  let cursor = 0;
  for (const part of [...locals, ...central, end]) {
    out.set(part, cursor);
    cursor += part.length;
  }
  return out;
}

const MANIFEST: CharacterManifest = {
  schemaVersion: 1,
  id: 'mika',
  name: 'Mika',
  description: 'A calm friend.',
  systemPrompt: 'You are Mika.',
  accentColor: '#7FC8F8',
  expressions: [
    {
      id: 'mika-idle',
      label: 'Calm',
      asset: 'expressions/idle.gif',
      state: 'idle',
    },
  ],
  outfits: [
    {
      id: 'default',
      label: 'Default',
      asset: 'outfits/default.png',
      default: true,
    },
  ],
  animations: [
    {
      id: 'mika-idle-loop',
      state: 'idle',
      asset: 'animations/idle.gif',
      loop: true,
    },
  ],
};

function manifestBytes(manifest: unknown = MANIFEST): Uint8Array {
  return encoder.encode(JSON.stringify(manifest));
}

describe('character manifest validation', () => {
  test('keeps a good manifest and clamps text', () => {
    const check = validateCharacterManifest(MANIFEST);
    expect(check.ok).toBe(true);
    if (check.ok) {
      expect(check.manifest.name).toBe('Mika');
      expect(check.manifest.animations).toHaveLength(1);
    }
  });

  test('refuses a manifest without a name or images', () => {
    const noName = validateCharacterManifest({
      animations: MANIFEST.animations,
    });
    expect(noName.ok).toBe(false);
    const noImages = validateCharacterManifest({ name: 'Mika' });
    expect(noImages.ok).toBe(false);
    if (!noImages.ok) {
      expect(noImages.errors.join(' ')).toContain('expression');
    }
    expect(validateCharacterManifest('nope').ok).toBe(false);
  });

  test('refuses unsafe asset paths', () => {
    const check = validateCharacterManifest({
      name: 'Bad',
      animations: [
        { id: 'x', state: 'idle', asset: '../../secret.gif', loop: true },
      ],
    });
    expect(check.ok).toBe(false);
    expect(isSafePackPath('expressions/idle.gif')).toBe(true);
    expect(isSafePackPath('../idle.gif')).toBe(false);
    expect(isSafePackPath('/sdcard/idle.gif')).toBe(false);
  });
});

describe('custom pack importer', () => {
  test('a single .gif becomes a full 8-state pack', async () => {
    const gif = new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]);
    const pack = await importCharacterPack(gif, 'My Maid.gif');
    expect(pack.manifest.name).toBe('My Maid');
    expect(pack.manifest.animations).toHaveLength(8);
    expect(pack.manifest.expressions[0].asset).toBe('My Maid.gif');
    expect(Object.keys(pack.files)).toEqual(['My Maid.gif']);
  });

  test('a ZIP folder with manifest.json imports cleanly', async () => {
    const zip = buildZip([
      {
        name: 'mika-pack/manifest.json',
        data: manifestBytes(),
        method: 0,
      },
      {
        name: 'mika-pack/expressions/idle.gif',
        data: new Uint8Array([1, 2, 3]),
        method: 0,
      },
    ]);
    const pack = await importCharacterPack(zip, 'mika-pack.zip');
    expect(pack.manifest.name).toBe('Mika');
    expect(pack.files['manifest.json']).toBeDefined();
    expect(pack.files['expressions/idle.gif']).toBeDefined();
    expect(pack.warnings).toEqual([]);
  });

  test('a deflated manifest uses the injected inflater', async () => {
    const zip = buildZip([
      { name: 'manifest.json', data: new Uint8Array([9, 9]), method: 8 },
    ]);
    const pack = await importCharacterPack(zip, 'pack.zip', {
      inflateRaw: () => manifestBytes(),
    });
    expect(pack.manifest.id).toBe('mika');
  });

  test('a ZIP without a manifest needs exactly one image', async () => {
    const zip = buildZip([
      {
        name: 'expressions/happy.gif',
        data: new Uint8Array([1]),
        method: 0,
      },
    ]);
    const pack = await importCharacterPack(zip, 'happy-pack.zip');
    expect(pack.manifest.name).toBe('happy-pack');
    expect(pack.manifest.animations).toHaveLength(8);
  });

  test('a ZIP with two images and no manifest is refused', async () => {
    const zip = buildZip([
      { name: 'idle.gif', data: new Uint8Array([1]), method: 0 },
      { name: 'happy.png', data: new Uint8Array([2]), method: 0 },
    ]);
    await expect(importCharacterPack(zip, 'pack.zip')).rejects.toThrow(
      'manifest.json',
    );
  });

  test('a broken manifest reports a clear message', async () => {
    const zip = buildZip([
      {
        name: 'manifest.json',
        data: encoder.encode('{not json'),
        method: 0,
      },
    ]);
    await expect(importCharacterPack(zip, 'pack.zip')).rejects.toThrow(
      'not valid JSON',
    );
    const nameless = buildZip([
      {
        name: 'manifest.json',
        data: encoder.encode(JSON.stringify({ animations: [] })),
        method: 0,
      },
    ]);
    await expect(importCharacterPack(nameless, 'pack.zip')).rejects.toThrow(
      'name',
    );
  });

  test('an unknown file type is refused', async () => {
    await expect(
      importCharacterPack(encoder.encode('hello'), 'notes.txt'),
    ).rejects.toThrow('.zip');
  });

  test('single image manifests copy the asset for every state', () => {
    const manifest = manifestFromSingleImage('rem.gif');
    expect(manifest.id).toBe('custom-rem');
    expect(manifest.animations.every(clip => clip.asset === 'rem.gif')).toBe(
      true,
    );
  });
});
