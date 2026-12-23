/**
 * Pet Pack schema, validation, fallback resolution and manifest builders.
 *
 * A pack matches the `devig-v1.2-best.zip` layout:
 *   pets/<id>/pack/pack.json
 *   pets/<id>/pack/<state>_sheet.png   (12 sheets)
 *   pets/<id>/store.json
 *   pets/<id>/README.md
 *
 * Kotlin mirrors this file in `PetPackFormat.kt`. Pure TypeScript so Jest can
 * test validation, fallback and export structure without Android.
 */

export const PET_STATES = [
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

export type PetState = (typeof PET_STATES)[number];

/** What each state means for the assistant and the bubble. */
export const PET_STATE_LABELS: Record<PetState, string> = {
  idle: 'Ready / resting',
  thinking: 'Thinking, web search or screen reading',
  working: 'Speaking or running a daily intent',
  attention: 'Chat card open or user typing',
  notification: 'New reply arrived or reminder triggered',
  dance: 'Task completed or reply pinned to notes',
  wave: 'Bubble first appears on screen',
  special: 'Long-press gesture or persona switched',
  tapLeft: 'Single tap on the left half of the bubble',
  tapRight: 'Single tap on the right half of the bubble',
  sleep: 'Tucked in fullscreen or idle over 30 s',
  error: 'Network, provider or action error',
};

/** Sheet file name for each state inside `pack/`. */
export const PET_STATE_SHEETS: Record<PetState, string> = {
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

export const PET_PACK_SCHEMA = 'bd-pet-pack/v1';
export const PET_STORE_SCHEMA = 'bd-pet-store/v1';
export const PET_DEFAULT_FPS = 10;
export const PET_MIN_FPS = 1;
export const PET_MAX_FPS = 30;
export const PET_MAX_FRAME_PX = 256;
export const PET_MAX_SHEET_DIMENSION = 8192;
export const PET_MAX_SHEET_BYTES = 32 * 1024 * 1024;
export const PET_MAX_PACK_BYTES = 128 * 1024 * 1024;
export const PET_MAX_ZIP_ENTRIES = 512;
export const PET_LIBRARY_DIR = 'pets';
export const PET_DEFAULT_PACK_ID = 'bd-default';

export const PET_BUBBLE_MODES = ['pack', 'image', 'ring'] as const;
export type PetBubbleMode = (typeof PET_BUBBLE_MODES)[number];

export const PET_BUBBLE_MODE_LABELS: Record<PetBubbleMode, string> = {
  pack: 'Animated Pet Pack',
  image: 'Single PNG/GIF',
  ring: 'Minimal Ring',
};

export interface PetStateSheet {
  /** PNG file name inside the pack folder, for example `idle_sheet.png`. */
  file: string;
  /** Number of frames in the sheet. */
  frames: number;
  /** Frame columns left to right. */
  columns: number;
  /** Frame rows top to bottom. */
  rows: number;
  /** Frame width in pixels (0 when the pack.json does not say). */
  frameWidth: number;
  /** Frame height in pixels (0 when the pack.json does not say). */
  frameHeight: number;
  /** Frames per second for this state. */
  fps: number;
  /** Set when this state reuses the idle sheet. */
  fallbackOf?: PetState;
}

export interface PetPackManifest {
  schema: string;
  id: string;
  name: string;
  version: string;
  fps: number;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  fallback: PetState;
  source?: string;
  createdAt?: string;
  states: Partial<Record<PetState, PetStateSheet>>;
}

export type PackValidationResult =
  | { ok: true; manifest: PetPackManifest }
  | { ok: false; errors: string[] };

export interface ResolvedStateSheet {
  /** State whose sheet is really used. */
  state: PetState;
  sheet: PetStateSheet;
  /** True when the requested state was missing and idle was used. */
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

export function clampPetFps(value: unknown): number {
  const raw =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+(\.\d+)?$/.test(value.trim())
        ? Number(value.trim())
        : PET_DEFAULT_FPS;
  if (!Number.isFinite(raw)) {
    return PET_DEFAULT_FPS;
  }
  return Math.min(PET_MAX_FPS, Math.max(PET_MIN_FPS, Math.round(raw)));
}

/** `DeviG` -> `devig`; always a safe folder name. */
export function slugifyPetName(name: string): string {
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
    return 'pet';
  }
  return /^[a-z]/.test(cleaned) ? cleaned : `pet-${cleaned}`;
}

export function isValidPetSlug(slug: string): boolean {
  return SLUG_PATTERN.test(String(slug ?? ''));
}

export function isValidSheetFile(file: string): boolean {
  return (
    SHEET_FILE_PATTERN.test(file) && !file.includes('..') && !file.includes('/')
  );
}

/** Read the PNG signature and IHDR size. Returns null for non-PNG bytes. */
export function parsePngHeader(bytes: Uint8Array | ArrayLike<number>): PngHeader | null {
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
  return {
    width,
    height,
    bitDepth: bytes[24],
    colorType: bytes[25],
  };
}

/**
 * Check one sprite sheet PNG against its manifest grid. Returns error text,
 * or null when the sheet is valid.
 */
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
  if (bytes.length > PET_MAX_SHEET_BYTES) {
    return 'Sheet PNG is larger than 32 MB.';
  }
  const header = parsePngHeader(bytes);
  if (!header) {
    return 'File is not a valid PNG.';
  }
  if (
    header.width > PET_MAX_SHEET_DIMENSION ||
    header.height > PET_MAX_SHEET_DIMENSION
  ) {
    return `Sheet PNG is larger than ${PET_MAX_SHEET_DIMENSION}px.`;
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
  if (width > PET_MAX_SHEET_DIMENSION || height > PET_MAX_SHEET_DIMENSION) {
    return {
      ok: false,
      error: `Sheet PNG is larger than ${PET_MAX_SHEET_DIMENSION}px.`,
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
      error:
        'Could not detect frames. Set columns (or rows) for this sheet PNG.',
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
  state: PetState,
  topFps: number,
): { sheet?: PetStateSheet; errors: string[] } {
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
    PET_STATE_SHEETS[state];
  const file = rawFile;
  if (
    rawFile.includes('/') ||
    rawFile.includes('\\') ||
    rawFile.includes('..') ||
    !isValidSheetFile(file)
  ) {
    errors.push(`State "${state}" needs a safe .png sheet file name.`);
  }
  const framesIn =
    toPositiveInt(entry.frames) ??
    toPositiveInt(entry.frameCount) ??
    toPositiveInt(entry.count);
  const columnsIn =
    toPositiveInt(entry.columns) ??
    toPositiveInt(entry.cols) ??
    toPositiveInt(entry.gridColumns);
  const rowsIn =
    toPositiveInt(entry.rows) ??
    toPositiveInt(entry.gridRows);
  let columns = columnsIn ?? 0;
  let rows = rowsIn ?? 0;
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
  const fps = clampPetFps(entry.fps ?? topFps);
  if (errors.length > 0) {
    return { errors };
  }
  return {
    sheet: {
      file,
      frames,
      columns,
      rows,
      frameWidth,
      frameHeight,
      fps,
    },
    errors: [],
  };
}

/**
 * Validate any pack.json that follows (or loosely follows) the devig layout
 * and normalize it into a `PetPackManifest`. Unknown extra fields are kept
 * out of the manifest but never cause a failure.
 */
export function validatePackJson(
  raw: unknown,
  options?: { defaultId?: string },
): PackValidationResult {
  const root = toRecord(raw);
  if (!root) {
    return { ok: false, errors: ['pack.json must be a JSON object.'] };
  }
  const errors: string[] = [];
  const nameRaw =
    toText(root.name) || toText(root.title) || toText(root.id) || '';
  const name = nameRaw || toText(options?.defaultId) || '';
  if (!name) {
    errors.push('pack.json needs a pet name.');
  }
  const idSource =
    toText(root.id) ||
    toText(root.slug) ||
    toText(options?.defaultId) ||
    name;
  const id = slugifyPetName(idSource || 'pet');
  const fps = clampPetFps(
    root.fps ?? root.frameRate ?? root.defaultFps ?? root.frame_fps,
  );
  const version = toText(root.version) || toText(root.packVersion) || '1.0';

  const statesSource =
    toRecord(root.states) ??
    toRecord(root.sheets) ??
    toRecord(root.animations) ??
    root;

  const states: Partial<Record<PetState, PetStateSheet>> = {};
  for (const state of PET_STATES) {
    const rawEntry = statesSource[state];
    if (rawEntry === undefined || rawEntry === null) {
      continue;
    }
    const parsed = parseStateEntry(rawEntry, state, fps);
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
  const manifest: PetPackManifest = {
    schema: PET_PACK_SCHEMA,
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
 * Pick the sheet for a state. Missing or unknown states use `idle_sheet.png`
 * (`idle`), so an incomplete or older pack always draws something.
 */
export function resolveStateSheet(
  manifest: PetPackManifest,
  state: string,
): ResolvedStateSheet | null {
  const idle = manifest.states.idle;
  if (!idle) {
    return null;
  }
  const known = (PET_STATES as readonly string[]).includes(state)
    ? (state as PetState)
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
  fallbackOf?: PetState;
}

export type PetSheetGridSize = PackSheetInput;

export interface BuildPackInput {
  name: string;
  slug?: string;
  version?: string;
  fps?: number;
  source?: string;
  createdAt?: string;
  states: Partial<Record<PetState, PackSheetInput>>;
}

/**
 * Build a canonical pack.json manifest. Every missing state gets its own
 * sheet file (a copy of idle_sheet.png made by the builder) and points back
 * to idle, so the archive always holds all 12 sheets like devig-v1.2-best.zip.
 */
export function buildPackJson(input: BuildPackInput): PetPackManifest {
  const name = String(input.name ?? '').trim();
  if (!name) {
    throw new Error('Pet name is required.');
  }
  const idleInput = input.states.idle;
  if (!idleInput) {
    throw new Error('The idle state needs a sheet or frames.');
  }
  const id = input.slug ? slugifyPetName(input.slug) : slugifyPetName(name);
  if (!isValidPetSlug(id)) {
    throw new Error('Pet name must contain a letter or digit.');
  }
  const fps = clampPetFps(input.fps ?? PET_DEFAULT_FPS);
  const states: Partial<Record<PetState, PetStateSheet>> = {};
  for (const state of PET_STATES) {
    const picked = state === 'idle' ? idleInput : input.states[state];
    const sheetInput = picked ?? idleInput;
    const columns = Math.max(1, Math.round(sheetInput.columns || 1));
    const rows = Math.max(1, Math.round(sheetInput.rows || 1));
    const frames = Math.min(
      columns * rows,
      Math.max(1, Math.round(sheetInput.frames || columns * rows)),
    );
    const entry: PetStateSheet = {
      file: PET_STATE_SHEETS[state],
      frames,
      columns,
      rows,
      frameWidth: Math.max(1, Math.round(sheetInput.frameWidth || 1)),
      frameHeight: Math.max(1, Math.round(sheetInput.frameHeight || 1)),
      fps: clampPetFps(sheetInput.fps ?? fps),
    };
    if (!picked && state !== 'idle') {
      entry.fallbackOf = 'idle';
    } else if (sheetInput.fallbackOf) {
      entry.fallbackOf = sheetInput.fallbackOf;
    }
    states[state] = entry;
  }
  const idle = states.idle as PetStateSheet;
  const manifest: PetPackManifest = {
    schema: PET_PACK_SCHEMA,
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
  };
  if (input.source) {
    manifest.source = input.source;
  }
  if (input.createdAt) {
    manifest.createdAt = input.createdAt;
  }
  return manifest;
}

export interface PetStoreBonding {
  taps: number;
  answers: number;
  streak: number;
  lastActiveDay: string;
}

export interface PetStore {
  schema: string;
  id: string;
  name: string;
  version: string;
  updatedAt: string;
  bonding: PetStoreBonding;
  [key: string]: unknown;
}

export function buildStoreJson(input: {
  slug: string;
  name: string;
  version?: string;
  bonding?: Partial<PetStoreBonding>;
  updatedAt?: string;
}): PetStore {
  const raw = input.bonding ?? {};
  const toCount = (value: unknown): number =>
    typeof value === 'number' && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : 0;
  return {
    schema: PET_STORE_SCHEMA,
    id: slugifyPetName(input.slug),
    name: String(input.name ?? '').trim() || 'Pet',
    version: String(input.version ?? '1.0'),
    updatedAt: input.updatedAt ?? new Date().toISOString(),
    bonding: {
      taps: toCount(raw.taps),
      answers: toCount(raw.answers),
      streak: toCount(raw.streak),
      lastActiveDay:
        typeof raw.lastActiveDay === 'string' ? raw.lastActiveDay : '',
    },
  };
}

export function buildReadme(manifest: PetPackManifest): string {
  const lines = [
    `# ${manifest.name} — Pet Pack`,
    '',
    `- Pack id: \`${manifest.id}\``,
    `- Version: ${manifest.version}`,
    `- Frames per second: ${manifest.fps}`,
    `- Schema: ${manifest.schema}`,
    '',
    '## States',
    '',
    '| State | Sheet | Frames | Grid |',
    '| --- | --- | --- | --- |',
  ];
  for (const state of PET_STATES) {
    const entry = manifest.states[state];
    if (!entry) {
      lines.push(`| ${state} | fallback to idle_sheet.png | 1 | 1x1 |`);
      continue;
    }
    const fallback = entry.fallbackOf ? ` (fallback: ${entry.fallbackOf})` : '';
    lines.push(
      `| ${state} | ${entry.file}${fallback} | ${entry.frames} | ${entry.columns}x${entry.rows} |`,
    );
  }
  lines.push(
    '',
    '## Folders',
    '',
    '- `pack/pack.json` — state list, frame grid and FPS.',
    '- `pack/*_sheet.png` — 12 sprite sheets.',
    '- `store.json` — offline bonding stats (taps, answers, daily streak).',
    '',
    'The bubble draws one active sheet at a time, downsampled to the bubble size.',
    'Every missing or unpicked state falls back to `idle_sheet.png`.',
    '',
  );
  return lines.join('\n');
}

export interface PetPackLayout {
  root: string;
  packDir: string;
  packJson: string;
  storeJson: string;
  readme: string;
  sheets: Record<PetState, string>;
}

/** Folder layout inside app storage and inside an exported `.zip`. */
export function petPackLayout(slug: string): PetPackLayout {
  const id = slugifyPetName(slug);
  const root = `${PET_LIBRARY_DIR}/${id}`;
  const packDir = `${root}/pack`;
  const sheets = {} as Record<PetState, string>;
  for (const state of PET_STATES) {
    sheets[state] = `${packDir}/${PET_STATE_SHEETS[state]}`;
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

/**
 * Entry list of an exported `<slug>-pack.zip`. It matches the folder layout of
 * `devig-v1.2-best.zip` (`pets/<id>/...`). Kotlin `PetPackManager.exportZip`
 * writes the same entries in this order.
 */
export function petPackExportEntries(slug: string): string[] {
  const layout = petPackLayout(slug);
  return [
    layout.packJson,
    ...PET_STATES.map(state => layout.sheets[state]),
    layout.storeJson,
    layout.readme,
  ];
}
