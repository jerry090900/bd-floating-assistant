/**
 * Assistant pack schema, validation and manifest builders.
 *
 * A pack folder looks like this, both in app storage (`filesDir/assistants/<id>/`)
 * and inside an exported `.zip` file:
 *
 *   assistants/<id>/pack/pack.json
 *   assistants/<id>/pack/<state>_sheet.png   (12 sheets)
 *   assistants/<id>/store.json
 *   assistants/<id>/README.md
 *
 * The bundled Rem pack also accepts a `.zip` with `pack.json` at the root
 * (`pack.json` + `*_sheet.png`, like `assistant-pack.zip`).
 *
 * This file is pure TypeScript, so Jest tests validation, fallback and the
 * `.zip` layout detection without Android. Kotlin mirrors it in
 * `AssistantPackFormat.kt`.
 */

export const ASSISTANT_STATES = [
  'idle',
  'thinking',
  'working',
  'attention',
  'notification',
  'dance',
  'wave',
  'special',
  'tapLeft',
  'tapRight',
  'sleep',
  'error',
] as const;

export type AssistantState = (typeof ASSISTANT_STATES)[number];

/** What each state means for the assistant and the bubble. */
export const ASSISTANT_STATE_LABELS: Record<AssistantState, string> = {
  idle: 'Ready / resting',
  thinking: 'Thinking, web search or screen reading',
  working: 'Speaking or running a daily intent',
  attention: 'Chat card open or user typing',
  notification: 'New reply arrived or reminder triggered',
  dance: 'Task completed or reply pinned to notes',
  wave: 'Assistant first appears on screen',
  special: 'Long-press gesture or persona switched',
  tapLeft: 'Single tap on the left half of the assistant',
  tapRight: 'Single tap on the right half of the assistant',
  sleep: 'Tucked in fullscreen or idle over 30 s',
  error: 'Network, provider or action error',
};

/** Sheet file name for each state inside `pack/`. */
export const ASSISTANT_STATE_SHEETS: Record<AssistantState, string> = {
  idle: 'idle_sheet.png',
  thinking: 'thinking_sheet.png',
  working: 'working_sheet.png',
  attention: 'attention_sheet.png',
  notification: 'notification_sheet.png',
  dance: 'dance_sheet.png',
  wave: 'wave_sheet.png',
  special: 'special_sheet.png',
  tapLeft: 'tapLeft_sheet.png',
  tapRight: 'tapRight_sheet.png',
  sleep: 'sleep_sheet.png',
  error: 'error_sheet.png',
};

export const ASSISTANT_PACK_SCHEMA = 'bd-assistant-pack/v1';
export const ASSISTANT_STORE_SCHEMA = 'bd-assistant-store/v1';
export const ASSISTANT_DEFAULT_FPS = 6;
export const ASSISTANT_MIN_FPS = 1;
export const ASSISTANT_MAX_FPS = 30;
export const ASSISTANT_MAX_FRAME_PX = 256;
export const ASSISTANT_MAX_SHEET_DIMENSION = 8192;
export const ASSISTANT_MAX_SHEET_BYTES = 32 * 1024 * 1024;
export const ASSISTANT_MAX_PACK_BYTES = 128 * 1024 * 1024;
export const ASSISTANT_MAX_ZIP_ENTRIES = 512;
export const ASSISTANT_LIBRARY_DIR = 'assistants';
/** The bundled character: Rem. Always present after the first launch. */
export const ASSISTANT_DEFAULT_ID = 'rem';
export const ASSISTANT_DEFAULT_NAME = 'Rem';
/** Old builds stored packs here; the importer migrates them once. */
export const ASSISTANT_LEGACY_LIBRARY_DIR = 'pets';

export interface AssistantStateSheet {
  /** PNG file name inside the pack folder, for example `idle_sheet.png`. */
  file: string;
  frames: number;
  columns: number;
  rows: number;
  frameWidth: number;
  frameHeight: number;
  fps: number;
  fallbackOf?: AssistantState;
}

export interface AssistantPackManifest {
  schema: string;
  id: string;
  name: string;
  version: string;
  fps: number;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  fallback: AssistantState;
  source?: string;
  createdAt?: string;
  states: Partial<Record<AssistantState, AssistantStateSheet>>;
}

export type PackValidationResult =
  | { ok: true; manifest: AssistantPackManifest }
  | { ok: false; errors: string[] };

export interface ResolvedStateSheet {
  state: AssistantState;
  sheet: AssistantStateSheet;
  usedFallback: boolean;
}

export interface PngHeader {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
}

export interface SheetGrid {
  columns: number;
  rows: number;
  frames: number;
  frameWidth: number;
  frameHeight: number;
}

const SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{0,47}$/;
const SHEET_FILE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}\.png$/;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function toRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return null;
  }
  return value as Record<string, unknown>;
}

function toPositiveInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const rounded = Math.round(value);
    return rounded > 0 ? rounded : null;
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return parsed > 0 ? parsed : null;
  }
  return null;
}

function toText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export function clampAssistantFps(value: unknown): number {
  const raw =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())
        ? Number(value.trim())
        : ASSISTANT_DEFAULT_FPS;
  if (!Number.isFinite(raw)) {
    return ASSISTANT_DEFAULT_FPS;
  }
  return Math.min(ASSISTANT_MAX_FPS, Math.max(ASSISTANT_MIN_FPS, Math.round(raw)));
}

/** `Rem` -> `rem`; always a safe folder name. */
export function slugifyAssistantName(name: string): string {
  const ascii = String(name ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  const cleaned = ascii
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  if (!cleaned) {
    return 'assistant';
  }
  return /^[a-z]/.test(cleaned) ? cleaned : `assistant-${cleaned}`;
}

export function isValidAssistantSlug(slug: string): boolean {
  return SLUG_PATTERN.test(String(slug ?? ''));
}

export function isValidSheetFile(file: string): boolean {
  return (
    SHEET_FILE_PATTERN.test(file) && !file.includes('..') && !file.includes('/')
  );
}

/** Read the PNG signature and IHDR size. Returns null for non-PNG bytes. */
export function parsePngHeader(
  bytes: Uint8Array | ArrayLike<number>,
): PngHeader | null {
  if (!bytes || bytes.length < 33) {
    return null;
  }
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      return null;
    }
  }
  const chunk = String.fromCharCode(bytes[12], bytes[13], bytes[14], bytes[15]);
  if (chunk !== 'IHDR') {
    return null;
  }
  const readU32 = (offset: number): number =>
    bytes[offset] * 16777216 +
    bytes[offset + 1] * 65536 +
    bytes[offset + 2] * 256 +
    bytes[offset + 3];
  const width = readU32(16);
  const height = readU32(20);
  if (width <= 0 || height <= 0) {
    return null;
  }
  return { width, height, bitDepth: bytes[24], colorType: bytes[25] };
}

/** Check one sprite sheet PNG against its manifest grid. */
export function validateSheetPng(
  bytes: Uint8Array | ArrayLike<number>,
  grid: {
    columns: number;
    rows: number;
    frames?: number;
    frameWidth?: number;
    frameHeight?: number;
  },
): string | null {
  if (!bytes || bytes.length === 0) {
    return 'Sheet PNG is empty.';
  }
  if (bytes.length > ASSISTANT_MAX_SHEET_BYTES) {
    return 'Sheet PNG is larger than 32 MB.';
  }
  const header = parsePngHeader(bytes);
  if (!header) {
    return 'File is not a valid PNG.';
  }
  if (
    header.width > ASSISTANT_MAX_SHEET_DIMENSION ||
    header.height > ASSISTANT_MAX_SHEET_DIMENSION
  ) {
    return `Sheet PNG is larger than ${ASSISTANT_MAX_SHEET_DIMENSION}px.`;
  }
  if (grid.columns < 1 || grid.rows < 1) {
    return 'Sheet needs at least one column and one row.';
  }
  if (header.width % grid.columns !== 0 || header.height % grid.rows !== 0) {
    return 'Sheet size does not divide into whole frames.';
  }
  const frameWidth = header.width / grid.columns;
  const frameHeight = header.height / grid.rows;
  if (grid.frameWidth && grid.frameWidth !== frameWidth) {
    return 'frameWidth does not match the PNG width and columns.';
  }
  if (grid.frameHeight && grid.frameHeight !== frameHeight) {
    return 'frameHeight does not match the PNG height and rows.';
  }
  if (grid.frames && grid.frames > grid.columns * grid.rows) {
    return 'frames is larger than columns x rows.';
  }
  return null;
}

export type SheetGridResult =
  | { ok: true; grid: SheetGrid }
  | { ok: false; error: string };

/**
 * Work out the frame grid of a pre-made sheet. With no columns/rows given, a
 * horizontal strip (`width / height` frames) or a vertical strip is detected
 * automatically. A square image is one frame.
 */
export function detectSheetGrid(
  width: number,
  height: number,
  columns?: number | null,
  rows?: number | null,
): SheetGridResult {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return { ok: false, error: 'Sheet PNG has no usable size.' };
  }
  if (width > ASSISTANT_MAX_SHEET_DIMENSION || height > ASSISTANT_MAX_SHEET_DIMENSION) {
    return {
      ok: false,
      error: `Sheet PNG is larger than ${ASSISTANT_MAX_SHEET_DIMENSION}px.`,
    };
  }
  const wantedCols = columns && columns > 0 ? Math.round(columns) : null;
  const wantedRows = rows && rows > 0 ? Math.round(rows) : null;
  let cols: number;
  let rowCount: number;
  if (wantedCols || wantedRows) {
    cols = wantedCols ?? 1;
    rowCount = wantedRows ?? 1;
  } else if (width === height) {
    cols = 1;
    rowCount = 1;
  } else if (width > height && width % height === 0) {
    cols = width / height;
    rowCount = 1;
  } else if (height > width && height % width === 0) {
    cols = 1;
    rowCount = height / width;
  } else {
    return {
      ok: false,
      error: 'Could not detect frames. Set columns (or rows) for this sheet PNG.',
    };
  }
  if (width % cols !== 0 || height % rowCount !== 0) {
    return {
      ok: false,
      error: `This PNG (${width}x${height}) does not divide into ${cols} column(s) and ${rowCount} row(s).`,
    };
  }
  return {
    ok: true,
    grid: {
      columns: cols,
      rows: rowCount,
      frames: cols * rowCount,
      frameWidth: width / cols,
      frameHeight: height / rowCount,
    },
  };
}

function parseStateEntry(
  rawEntry: unknown,
  state: AssistantState,
  topFps: number,
  pngSize?: { width: number; height: number },
): { sheet?: AssistantStateSheet; errors: string[] } {
  const errors: string[] = [];
  let entry: Record<string, unknown>;
  if (typeof rawEntry === 'string') {
    entry = { file: rawEntry };
  } else {
    const record = toRecord(rawEntry);
    if (!record) {
      return { errors: [`State "${state}" must be a file name or an object.`] };
    }
    entry = record;
  }
  const rawFile =
    toText(entry.file) ||
    toText(entry.sheet) ||
    toText(entry.filename) ||
    toText(entry.src) ||
    toText(entry.path) ||
    ASSISTANT_STATE_SHEETS[state];
  if (!isValidSheetFile(rawFile)) {
    errors.push(`State "${state}" needs a safe .png sheet file name.`);
  }
  const framesIn =
    toPositiveInt(entry.frames) ??
    toPositiveInt(entry.frameCount) ??
    toPositiveInt(entry.count);
  let columns =
    toPositiveInt(entry.columns) ??
    toPositiveInt(entry.cols) ??
    toPositiveInt(entry.gridColumns) ??
    0;
  let rows =
    toPositiveInt(entry.rows) ?? toPositiveInt(entry.gridRows) ?? 0;
  let frames = framesIn ?? 0;

  if (columns && rows) {
    frames = frames || columns * rows;
    if (frames > columns * rows) {
      errors.push(
        `State "${state}" has more frames (${frames}) than columns x rows.`,
      );
    }
  } else if (columns && !rows) {
    rows = frames ? Math.ceil(frames / columns) : 1;
  } else if (rows && !columns) {
    columns = frames ? Math.ceil(frames / rows) : 1;
  } else if (frames) {
    columns = frames;
    rows = 1;
  } else if (pngSize && pngSize.width > 0 && pngSize.height > 0) {
    // Custom packs often list a sheet without a grid: use width / height.
    const detected = detectSheetGrid(pngSize.width, pngSize.height);
    if (!detected.ok) {
      errors.push(`State "${state}": ${detected.error}`);
    } else {
      columns = detected.grid.columns;
      rows = detected.grid.rows;
      frames = detected.grid.frames;
    }
  } else {
    columns = 1;
    rows = 1;
    frames = 1;
  }
  if (!frames) {
    frames = columns * rows;
  }
  const frameWidth =
    toPositiveInt(entry.frameWidth) ??
    toPositiveInt(entry.frameW) ??
    toPositiveInt(entry.cellWidth) ??
    0;
  const frameHeight =
    toPositiveInt(entry.frameHeight) ??
    toPositiveInt(entry.frameH) ??
    toPositiveInt(entry.cellHeight) ??
    0;
  const fps = clampAssistantFps(entry.fps ?? topFps);
  if (errors.length > 0) {
    return { errors };
  }
  return {
    sheet: { file: rawFile, frames, columns, rows, frameWidth, frameHeight, fps },
    errors: [],
  };
}

/**
 * Validate any pack.json that follows the Rem layout and normalize it into an
 * `AssistantPackManifest`. `pngSizes` lets a sheet without a declared grid
 * fall back to `width / height`.
 */
export function validatePackJson(
  raw: unknown,
  options?: {
    defaultId?: string;
    pngSizes?: Partial<Record<string, { width: number; height: number }>>;
  },
): PackValidationResult {
  const root = toRecord(raw);
  if (!root) {
    return { ok: false, errors: ['pack.json must be a JSON object.'] };
  }
  const errors: string[] = [];
  const name =
    toText(root.name) || toText(root.title) || toText(options?.defaultId) || '';
  if (!name) {
    errors.push('pack.json needs an assistant name.');
  }
  const idSource = toText(root.id) || toText(root.slug) || name || 'assistant';
  const id = slugifyAssistantName(idSource);
  const fps = clampAssistantFps(
    root.fps ?? root.frameRate ?? root.defaultFps ?? root.frame_fps,
  );
  const version = toText(root.version) || '1.0';

  const statesSource =
    toRecord(root.states) ??
    toRecord(root.sheets) ??
    toRecord(root.animations) ??
    root;

  const states: Partial<Record<AssistantState, AssistantStateSheet>> = {};
  for (const state of ASSISTANT_STATES) {
    const rawEntry = statesSource[state];
    if (rawEntry === undefined || rawEntry === null) {
      continue;
    }
    const record = toRecord(rawEntry);
    const declaredFile = record
      ? toText(record.file) ||
        toText(record.sheet) ||
        toText(record.filename) ||
        toText(record.src) ||
        toText(record.path)
      : typeof rawEntry === 'string'
        ? rawEntry
        : '';
    const known = options?.pngSizes?.[declaredFile || ASSISTANT_STATE_SHEETS[state]];
    const parsed = parseStateEntry(rawEntry, state, fps, known);
    if (parsed.errors.length > 0) {
      errors.push(...parsed.errors);
    } else if (parsed.sheet) {
      states[state] = parsed.sheet;
    }
  }
  if (!states.idle) {
    errors.push('pack.json needs an idle state (idle_sheet.png).');
  }
  if (errors.length > 0 || !states.idle) {
    return { ok: false, errors };
  }
  const idle = states.idle;
  const manifest: AssistantPackManifest = {
    schema: ASSISTANT_PACK_SCHEMA,
    id,
    name,
    version,
    fps,
    frameWidth: idle.frameWidth,
    frameHeight: idle.frameHeight,
    columns: idle.columns,
    rows: idle.rows,
    fallback: 'idle',
    states,
  };
  const source = toText(root.source);
  if (source) {
    manifest.source = source;
  }
  const createdAt = toText(root.createdAt);
  if (createdAt) {
    manifest.createdAt = createdAt;
  }
  return { ok: true, manifest };
}

/**
 * Pick the sheet for a state. Missing or unknown states use `idle_sheet.png`,
 * so an incomplete pack always draws something.
 */
export function resolveStateSheet(
  manifest: AssistantPackManifest,
  state: string,
): ResolvedStateSheet | null {
  const idle = manifest.states.idle;
  if (!idle) {
    return null;
  }
  const known = (ASSISTANT_STATES as readonly string[]).includes(state)
    ? (state as AssistantState)
    : null;
  const direct = known ? manifest.states[known] : undefined;
  if (known && direct) {
    return { state: known, sheet: direct, usedFallback: false };
  }
  return { state: 'idle', sheet: idle, usedFallback: true };
}

export interface PackSheetInput {
  columns: number;
  rows: number;
  frames: number;
  frameWidth: number;
  frameHeight: number;
  fps?: number;
  fallbackOf?: AssistantState;
}

export interface BuildPackInput {
  name: string;
  slug?: string;
  version?: string;
  fps?: number;
  source?: string;
  createdAt?: string;
  states: Partial<Record<AssistantState, PackSheetInput>>;
}

/**
 * Build a canonical pack.json manifest. Every missing state gets its own sheet
 * file (a copy of idle_sheet.png made by the builder) and points back to idle.
 */
export function buildPackJson(input: BuildPackInput): AssistantPackManifest {
  const name = String(input.name ?? '').trim();
  if (!name) {
    throw new Error('Assistant name is required.');
  }
  const idleInput = input.states.idle;
  if (!idleInput) {
    throw new Error('The idle state needs a sheet first.');
  }
  const id = input.slug ? slugifyAssistantName(input.slug) : slugifyAssistantName(name);
  if (!isValidAssistantSlug(id)) {
    throw new Error('Assistant name must contain a letter or digit.');
  }
  const fps = clampAssistantFps(input.fps ?? ASSISTANT_DEFAULT_FPS);
  const states: Partial<Record<AssistantState, AssistantStateSheet>> = {};
  for (const state of ASSISTANT_STATES) {
    const picked = state === 'idle' ? idleInput : input.states[state];
    const sheetInput = picked ?? idleInput;
    const columns = Math.max(1, Math.round(sheetInput.columns || 1));
    const rows = Math.max(1, Math.round(sheetInput.rows || 1));
    const frames = Math.min(
      columns * rows,
      Math.max(1, Math.round(sheetInput.frames || columns * rows)),
    );
    const entry: AssistantStateSheet = {
      file: ASSISTANT_STATE_SHEETS[state],
      frames,
      columns,
      rows,
      frameWidth: Math.max(1, Math.round(sheetInput.frameWidth || 1)),
      frameHeight: Math.max(1, Math.round(sheetInput.frameHeight || 1)),
      fps: clampAssistantFps(sheetInput.fps ?? fps),
    };
    if (!picked && state !== 'idle') {
      entry.fallbackOf = 'idle';
    } else if (sheetInput.fallbackOf) {
      entry.fallbackOf = sheetInput.fallbackOf;
    }
    states[state] = entry;
  }
  const idle = states.idle as AssistantStateSheet;
  return {
    schema: ASSISTANT_PACK_SCHEMA,
    id,
    name,
    version: String(input.version ?? '1.0'),
    fps,
    frameWidth: idle.frameWidth,
    frameHeight: idle.frameHeight,
    columns: idle.columns,
    rows: idle.rows,
    fallback: 'idle',
    states,
    ...(input.source ? { source: input.source } : {}),
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  };
}

export interface AssistantPackLayout {
  root: string;
  packDir: string;
  packJson: string;
  storeJson: string;
  readme: string;
  sheets: Record<AssistantState, string>;
}

/** Folder layout inside app storage and inside an exported `.zip`. */
export function assistantPackLayout(slug: string): AssistantPackLayout {
  const id = slugifyAssistantName(slug);
  const root = `${ASSISTANT_LIBRARY_DIR}/${id}`;
  const packDir = `${root}/pack`;
  const sheets = {} as Record<AssistantState, string>;
  for (const state of ASSISTANT_STATES) {
    sheets[state] = `${packDir}/${ASSISTANT_STATE_SHEETS[state]}`;
  }
  return {
    root,
    packDir,
    packJson: `${packDir}/pack.json`,
    storeJson: `${root}/store.json`,
    readme: `${root}/README.md`,
    sheets,
  };
}

/** Entry list of an exported `<id>-pack.zip`. */
export function assistantPackExportEntries(slug: string): string[] {
  const layout = assistantPackLayout(slug);
  return [
    layout.packJson,
    ...ASSISTANT_STATES.map(state => layout.sheets[state]),
    layout.storeJson,
    layout.readme,
  ];
}

/** Files that operating systems add to a `.zip` and the importer ignores. */
export function isIgnoredZipEntry(name: string): boolean {
  const clean = name.replace(/\\/g, '/');
  return (
    clean.startsWith('__MACOSX/') ||
    clean.includes('/__MACOSX/') ||
    clean.endsWith('.DS_Store') ||
    clean.split('/').some(part => part.startsWith('.'))
  );
}

/**
 * Find the pack root inside a `.zip` entry list. Accepts three layouts:
 *
 *   pack.json + *_sheet.png            (root level, like assistant-pack.zip)
 *   pack/pack.json                     (a `pack/` folder anywhere)
 *   assistants/<id>/pack/pack.json     (exported library layout)
 *   pets/<id>/pack/pack.json           (older exported library layout)
 *
 * Returns the folder that holds `pack.json`, or null.
 */
export function detectPackRoot(entries: readonly string[]): string | null {
  const files = entries.map(name => name.replace(/\\/g, '/')).filter(name => {
    const clean = name.endsWith('/') ? name.slice(0, -1) : name;
    return clean.length > 0 && !isIgnoredZipEntry(clean);
  });
  const roots: string[] = [];
  for (const name of files) {
    const parts = name.split('/');
    if (parts[parts.length - 1] !== 'pack.json') {
      continue;
    }
    const folder = parts.slice(0, -1).join('/');
    roots.push(folder);
  }
  if (roots.length === 0) {
    return null;
  }
  // Prefer a real `pack/` folder, then a root-level pack.json.
  const inPackFolder = roots.find(root => root.split('/').pop() === 'pack');
  if (inPackFolder) {
    return inPackFolder;
  }
  const withLibraryParent = roots.find(root => {
    const parts = root.split('/').filter(Boolean);
    const parent = parts[parts.length - 2] ?? '';
    return parent === ASSISTANT_LIBRARY_DIR || parent === ASSISTANT_LEGACY_LIBRARY_DIR;
  });
  if (withLibraryParent) {
    return withLibraryParent;
  }
  return (
    roots.find(root => root === '') ??
    roots[0] ??
    null
  );
}
