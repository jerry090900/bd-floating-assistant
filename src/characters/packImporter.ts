/* eslint-disable no-bitwise -- ZIP headers and UTF-8 use byte masks. */
/**
 * Custom character pack importer and manifest validator.
 *
 * Accepted files:
 * - `.gif` or `.png`: a single image pack. Every state uses the same image.
 * - `.zip`: a pack folder with `manifest.json`, `expressions/`, `outfits/`
 *   and `animations/`. A zip with only images gets a manifest made for it.
 *
 * The zip reader is small and dependency free. Stored entries work
 * everywhere; deflated entries use the platform `DecompressionStream` or an
 * injected `inflateRaw`.
 */

import {
  CHARACTER_MANIFEST_SCHEMA_VERSION,
  DEFAULT_CHARACTER_ACCENT,
  MAX_CHARACTER_ANIMATIONS,
  MAX_CHARACTER_DESCRIPTION,
  MAX_CHARACTER_EXPRESSIONS,
  MAX_CHARACTER_NAME,
  MAX_CHARACTER_OUTFITS,
  MAX_CHARACTER_PROMPT,
  isCharacterState,
  toCharacterId,
  type CharacterAnimationClip,
  type CharacterExpression,
  type CharacterManifest,
  type CharacterOutfit,
  type CharacterState,
} from './types';

export const MAX_PACK_BYTES = 8 * 1024 * 1024;
export const MAX_PACK_ENTRIES = 512;
const MAX_MANIFEST_CHARS = 64 * 1024;

const ALL_STATES: readonly CharacterState[] = [
  'idle',
  'thinking',
  'speaking',
  'happy',
  'playful',
  'surprised',
  'bored',
  'sleeping',
  'error',
];

const IMAGE_EXTENSION = /\.(gif|png|webp|jpg|jpeg)$/i;
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

export type ManifestCheck =
  | { ok: true; manifest: CharacterManifest }
  | { ok: false; errors: string[] };

/** UTF-8 decode without DOM types (React Native has no TextDecoder). */
export function utf8Decode(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const byte = bytes[i++];
    if (byte < 0x80) {
      out += String.fromCharCode(byte);
    } else if (byte < 0xe0 && i < bytes.length) {
      out += String.fromCharCode(((byte & 0x1f) << 6) | (bytes[i++] & 0x3f));
    } else if (byte < 0xf0 && i + 1 < bytes.length) {
      out += String.fromCharCode(
        ((byte & 0x0f) << 12) |
          ((bytes[i++] & 0x3f) << 6) |
          (bytes[i++] & 0x3f),
      );
    } else if (i + 2 < bytes.length) {
      const code =
        ((byte & 0x07) << 18) |
        ((bytes[i++] & 0x3f) << 12) |
        ((bytes[i++] & 0x3f) << 6) |
        (bytes[i++] & 0x3f);
      out += String.fromCodePoint(code);
    }
  }
  return out;
}

/** UTF-8 encode without DOM types. */
export function utf8Encode(text: string): Uint8Array {
  const bytes: number[] = [];
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      bytes.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function cleanText(value: unknown, limit: number): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value.replace(/\s+/g, ' ').trim().slice(0, limit);
}

function cleanAsset(value: unknown): string {
  if (typeof value !== 'string') {
    return '';
  }
  return value
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .trim()
    .slice(0, 160);
}

/** Safe relative pack path: no `..`, no drive, no leading slash. */
export function isSafePackPath(path: string): boolean {
  const clean = path.replace(/\\/g, '/').trim();
  if (!clean || clean.startsWith('/') || /^[a-zA-Z]:/.test(clean)) {
    return false;
  }
  const parts = clean.split('/');
  return parts.every(part => part !== '' && part !== '.' && part !== '..');
}

function normalizeId(value: unknown, fallback: string): string {
  const raw = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (ID_PATTERN.test(raw) && raw.length <= 40) {
    return raw;
  }
  return toCharacterId(raw || fallback);
}

function normalizeExpressions(
  value: unknown,
  animations: CharacterAnimationClip[],
): { list: CharacterExpression[]; errors: string[] } {
  const errors: string[] = [];
  const list: CharacterExpression[] = [];
  const seen = new Set<string>();
  const items = Array.isArray(value) ? value : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const raw = item as Record<string, unknown>;
    const asset = cleanAsset(raw.asset);
    if (!asset || !isSafePackPath(asset)) {
      errors.push('An expression has an unsafe or empty asset path.');
      continue;
    }
    const label = cleanText(raw.label, 40) || 'Expression';
    const id = normalizeId(raw.id, label);
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const state = isCharacterState(raw.state) ? raw.state : 'idle';
    list.push({ id, label, asset, state });
    if (list.length >= MAX_CHARACTER_EXPRESSIONS) {
      break;
    }
  }
  if (list.length === 0 && animations.length > 0) {
    for (const clip of animations.slice(0, MAX_CHARACTER_EXPRESSIONS)) {
      const id = `expr-${clip.state}`;
      if (!seen.has(id)) {
        seen.add(id);
        list.push({
          id,
          label: clip.state,
          asset: clip.asset,
          state: clip.state,
        });
      }
    }
  }
  return { list, errors };
}

function normalizeOutfits(value: unknown): CharacterOutfit[] {
  const list: CharacterOutfit[] = [];
  const seen = new Set<string>();
  const items = Array.isArray(value) ? value : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const raw = item as Record<string, unknown>;
    const asset = cleanAsset(raw.asset);
    if (!asset || !isSafePackPath(asset)) {
      continue;
    }
    const label = cleanText(raw.label, 40) || 'Outfit';
    const id = normalizeId(raw.id, label);
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const outfit: CharacterOutfit = { id, label, asset };
    if (raw.default === true) {
      outfit.default = true;
    }
    list.push(outfit);
    if (list.length >= MAX_CHARACTER_OUTFITS) {
      break;
    }
  }
  return list;
}

function normalizeAnimations(value: unknown): {
  list: CharacterAnimationClip[];
  errors: string[];
} {
  const list: CharacterAnimationClip[] = [];
  const seen = new Set<string>();
  const errors: string[] = [];
  const items = Array.isArray(value) ? value : [];
  for (const item of items) {
    if (!item || typeof item !== 'object') {
      continue;
    }
    const raw = item as Record<string, unknown>;
    const asset = cleanAsset(raw.asset);
    if (!asset || !isSafePackPath(asset)) {
      errors.push('An animation has an unsafe or empty asset path.');
      continue;
    }
    const state: CharacterState = isCharacterState(raw.state)
      ? raw.state
      : 'idle';
    const id = normalizeId(raw.id, `${state}-loop`);
    if (seen.has(id)) {
      continue;
    }
    seen.add(id);
    const clip: CharacterAnimationClip = {
      id,
      state,
      asset,
      loop: raw.loop !== false,
    };
    if (
      typeof raw.durationMs === 'number' &&
      Number.isFinite(raw.durationMs) &&
      raw.durationMs > 0
    ) {
      clip.durationMs = Math.min(60_000, Math.round(raw.durationMs));
    }
    list.push(clip);
    if (list.length >= MAX_CHARACTER_ANIMATIONS) {
      break;
    }
  }
  return { list, errors };
}

/** Check and clean an unknown manifest value. */
export function validateCharacterManifest(raw: unknown): ManifestCheck {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['The manifest must be a JSON object.'] };
  }
  const source = raw as Record<string, unknown>;
  const errors: string[] = [];
  const name = cleanText(source.name, MAX_CHARACTER_NAME);
  if (!name) {
    errors.push('The character needs a name.');
  }
  const animations = normalizeAnimations(source.animations);
  errors.push(...animations.errors);
  const expressions = normalizeExpressions(source.expressions, animations.list);
  errors.push(...expressions.errors);
  if (expressions.list.length === 0 && animations.list.length === 0) {
    errors.push('Add at least one expression or animation image.');
  }
  const outfits = normalizeOutfits(source.outfits);
  const accentRaw = cleanText(source.accentColor, 7);
  const accentColor = HEX_COLOR.test(accentRaw)
    ? accentRaw.toUpperCase()
    : DEFAULT_CHARACTER_ACCENT;
  const behaviorIds = Array.isArray(source.behaviors)
    ? source.behaviors
        .map(item => cleanText(item, 40))
        .filter(Boolean)
        .slice(0, 16)
    : [];
  if (errors.length > 0) {
    return { ok: false, errors };
  }
  const manifest: CharacterManifest = {
    schemaVersion: CHARACTER_MANIFEST_SCHEMA_VERSION,
    id: normalizeId(source.id, name),
    name,
    description: cleanText(source.description, MAX_CHARACTER_DESCRIPTION),
    systemPrompt: cleanText(source.systemPrompt, MAX_CHARACTER_PROMPT),
    accentColor,
    expressions: expressions.list,
    outfits,
    animations: animations.list,
  };
  if (behaviorIds.length > 0) {
    manifest.behaviors = behaviorIds;
  }
  const author = cleanText(source.author, 40);
  if (author) {
    manifest.author = author;
  }
  if (
    typeof source.createdAt === 'number' &&
    Number.isFinite(source.createdAt)
  ) {
    manifest.createdAt = Math.max(0, Math.round(source.createdAt));
  }
  return { ok: true, manifest };
}

/** A complete manifest for one image file (a single `.gif` or `.png`). */
export function manifestFromSingleImage(fileName: string): CharacterManifest {
  const base = fileName.replace(/^.*[\\/]/, '').replace(IMAGE_EXTENSION, '');
  const id = `custom-${toCharacterId(base)}`;
  const name =
    base.replace(/[_-]+/g, ' ').trim().slice(0, MAX_CHARACTER_NAME) ||
    'My character';
  const asset = fileName.replace(/^.*[\\/]/, '');
  return {
    schemaVersion: CHARACTER_MANIFEST_SCHEMA_VERSION,
    id,
    name,
    description: `Custom character made from ${asset}.`,
    systemPrompt: '',
    accentColor: DEFAULT_CHARACTER_ACCENT,
    expressions: ALL_STATES.map(state => ({
      id: `custom-${state}`,
      label: state,
      asset,
      state,
    })),
    outfits: [],
    animations: ALL_STATES.map(state => ({
      id: `custom-${state}-loop`,
      state,
      asset,
      loop: true,
    })),
  };
}

// ---------------------------------------------------------------------------
// Small zip reader
// ---------------------------------------------------------------------------

export interface InflateOptions {
  compressedSize: number;
  uncompressedSize: number;
}

export type InflateRaw = (
  data: Uint8Array,
  options: InflateOptions,
) => Promise<Uint8Array> | Uint8Array;

export interface CharacterPackImportOptions {
  inflateRaw?: InflateRaw;
  maxBytes?: number;
}

export interface ImportedCharacterPack {
  manifest: CharacterManifest;
  /** Files by relative pack path. Folders are not included. */
  files: Record<string, Uint8Array>;
  warnings: string[];
  sourceName: string;
}

interface InflateStream {
  writable: {
    getWriter(): {
      write(chunk: Uint8Array): Promise<void>;
      close(): Promise<void>;
    };
  };
  readable: {
    getReader(): {
      read(): Promise<{ done: boolean; value?: Uint8Array }>;
    };
  };
}

async function defaultInflateRaw(
  data: Uint8Array,
  _options: InflateOptions,
): Promise<Uint8Array> {
  const Ctor = (
    globalThis as unknown as {
      DecompressionStream?: new (format: string) => InflateStream;
    }
  ).DecompressionStream;
  if (!Ctor) {
    throw new Error(
      'This build cannot unzip compressed entries. Use a stored ZIP or pass inflateRaw.',
    );
  }
  const stream = new Ctor('deflate-raw');
  const writer = stream.writable.getWriter();
  const done = writer.write(data).then(() => writer.close());
  const reader = stream.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done: end, value } = await reader.read();
    if (end) {
      break;
    }
    if (value) {
      chunks.push(value);
      total += value.length;
    }
  }
  await done;
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function readU16(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readU32(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function findEndOfCentralDirectory(view: DataView): number {
  const min = Math.max(0, view.byteLength - 22 - 65_535);
  for (let i = view.byteLength - 22; i >= min; i -= 1) {
    if (readU32(view, i) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

function decodeName(bytes: Uint8Array): string {
  return utf8Decode(bytes);
}

interface RawZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localOffset: number;
}

function readCentralDirectory(bytes: Uint8Array): {
  entries: RawZipEntry[];
  warnings: string[];
} {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const warnings: string[] = [];
  const eocd = findEndOfCentralDirectory(view);
  if (eocd < 0) {
    throw new Error('This file is not a ZIP pack.');
  }
  const total = readU16(view, eocd + 10);
  const cdOffset = readU32(view, eocd + 16);
  if (total > MAX_PACK_ENTRIES) {
    throw new Error('The pack has too many files (max 512).');
  }
  const entries: RawZipEntry[] = [];
  let cursor = cdOffset;
  for (let i = 0; i < total; i += 1) {
    if (cursor + 46 > bytes.length || readU32(view, cursor) !== 0x02014b50) {
      warnings.push('The ZIP folder list ended early.');
      break;
    }
    const method = readU16(view, cursor + 10);
    const compressedSize = readU32(view, cursor + 20);
    const uncompressedSize = readU32(view, cursor + 24);
    const nameLen = readU16(view, cursor + 28);
    const extraLen = readU16(view, cursor + 30);
    const commentLen = readU16(view, cursor + 32);
    const localOffset = readU32(view, cursor + 42);
    const nameBytes = bytes.subarray(cursor + 46, cursor + 46 + nameLen);
    entries.push({
      name: decodeName(nameBytes),
      method,
      compressedSize,
      uncompressedSize,
      localOffset,
    });
    cursor += 46 + nameLen + extraLen + commentLen;
  }
  return { entries, warnings };
}

/** Strip one common top folder: `my-pack/manifest.json` -> `manifest.json`. */
function stripCommonFolder(names: string[]): (name: string) => string {
  const tops = new Set<string>();
  for (const name of names) {
    const parts = name.split('/');
    if (parts.length < 2) {
      return value => value;
    }
    tops.add(parts[0]);
  }
  if (tops.size !== 1) {
    return value => value;
  }
  const prefix = `${Array.from(tops)[0]}/`;
  return value =>
    value.startsWith(prefix) ? value.slice(prefix.length) : value;
}

async function unzip(
  bytes: Uint8Array,
  options: CharacterPackImportOptions,
): Promise<{ files: Record<string, Uint8Array>; warnings: string[] }> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const { entries, warnings } = readCentralDirectory(bytes);
  const maxBytes = options.maxBytes ?? MAX_PACK_BYTES;
  const inflate = options.inflateRaw ?? defaultInflateRaw;
  const wanted = entries.filter(
    entry => !entry.name.endsWith('/') && !entry.name.startsWith('__MACOSX/'),
  );
  const strip = stripCommonFolder(wanted.map(entry => entry.name));
  const files: Record<string, Uint8Array> = {};
  let total = 0;
  for (const entry of wanted) {
    const path = strip(entry.name.replace(/\\/g, '/'));
    if (!isSafePackPath(path)) {
      warnings.push(`Skipped unsafe path: ${entry.name}`);
      continue;
    }
    if (entry.uncompressedSize > maxBytes) {
      throw new Error('A file in the pack is too large (max 8 MB).');
    }
    if (path !== MANIFEST_NAME && !IMAGE_EXTENSION.test(path)) {
      continue;
    }
    if (entry.localOffset < 0 || entry.localOffset + 30 > bytes.length) {
      warnings.push(`Skipped unreadable file: ${path}`);
      continue;
    }
    const nameLen = readU16(view, entry.localOffset + 26);
    const extraLen = readU16(view, entry.localOffset + 28);
    const start = entry.localOffset + 30 + nameLen + extraLen;
    const end = start + entry.compressedSize;
    if (end > bytes.length) {
      warnings.push(`Skipped cut file: ${path}`);
      continue;
    }
    const raw = bytes.subarray(start, end);
    let data: Uint8Array;
    if (entry.method === 0) {
      data = raw.slice();
    } else if (entry.method === 8) {
      data = await inflate(raw, {
        compressedSize: entry.compressedSize,
        uncompressedSize: entry.uncompressedSize,
      });
    } else {
      warnings.push(`Skipped compressed file: ${path}`);
      continue;
    }
    total += data.length;
    if (total > maxBytes) {
      throw new Error('The pack is too large after unpacking (max 8 MB).');
    }
    files[path] = data;
  }
  return { files, warnings };
}

export const MANIFEST_NAME = 'manifest.json';

function utf8(bytes: Uint8Array): string {
  return utf8Decode(bytes);
}

/** Import one `.zip`, `.gif` or `.png` character pack. */
export async function importCharacterPack(
  bytes: Uint8Array,
  fileName: string,
  options: CharacterPackImportOptions = {},
): Promise<ImportedCharacterPack> {
  const sourceName = fileName.replace(/^.*[\\/]/, '');
  const maxBytes = options.maxBytes ?? MAX_PACK_BYTES;
  if (bytes.length === 0) {
    throw new Error('The file is empty.');
  }
  if (bytes.length > maxBytes) {
    throw new Error('The file is too large (max 8 MB).');
  }
  const isZip =
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04;
  if (!isZip) {
    if (!IMAGE_EXTENSION.test(sourceName)) {
      throw new Error('Choose a .zip pack, or a .gif / .png character image.');
    }
    const manifest = manifestFromSingleImage(sourceName);
    return {
      manifest,
      files: { [sourceName]: bytes.slice() },
      warnings: [],
      sourceName,
    };
  }
  const { files, warnings } = await unzip(bytes, options);
  const manifestBytes = files[MANIFEST_NAME];
  if (manifestBytes) {
    if (manifestBytes.length > MAX_MANIFEST_CHARS) {
      throw new Error('manifest.json is too large.');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(utf8(manifestBytes));
    } catch {
      throw new Error('manifest.json is not valid JSON.');
    }
    const check = validateCharacterManifest(parsed);
    if (!check.ok) {
      throw new Error(check.errors.join(' '));
    }
    return { manifest: check.manifest, files, warnings, sourceName };
  }
  const images = Object.keys(files).filter(path => IMAGE_EXTENSION.test(path));
  if (images.length === 1) {
    const manifest = manifestFromSingleImage(images[0]);
    manifest.id = `custom-${toCharacterId(sourceName.replace(/\.zip$/i, ''))}`;
    manifest.name =
      sourceName.replace(/\.zip$/i, '').slice(0, MAX_CHARACTER_NAME) ||
      manifest.name;
    return { manifest, files, warnings, sourceName };
  }
  throw new Error('The pack needs a manifest.json file.');
}
