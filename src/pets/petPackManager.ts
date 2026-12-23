/**
 * Pet pack manager: the JS side of import, studio build, activation and
 * `.zip` export. File work stays in Kotlin (`PetPackManager.kt`); this module
 * validates the studio draft, builds the canonical manifest request and keeps
 * every failure as data so a corrupt pack never crashes the bubble.
 */

import {NativeModules} from 'react-native';
import {
  PET_BUBBLE_MODES,
  PET_DEFAULT_FPS,
  PET_MAX_FRAME_PX,
  PET_STATE_LABELS,
  PET_STATES,
  PET_STATE_SHEETS,
  buildPackJson,
  clampPetFps,
  detectSheetGrid,
  isValidPetSlug,
  slugifyPetName,
  type PetBubbleMode,
  type PetPackManifest,
  type PetSheetGridSize,
  type PetState,
} from './petPackTypes';

export interface StudioPng {
  /** Temp id from the native picker. */
  id: string;
  name: string;
  /** Private path inside the app cache; never sent anywhere. */
  path: string;
  width: number;
  height: number;
  bytes: number;
}

export type StudioStateSource =
  | {
      kind: 'sheet';
      image: StudioPng;
      columns?: number | null;
      rows?: number | null;
    }
  | {
      kind: 'frames';
      images: StudioPng[];
      columns?: number | null;
    };

export interface PetStudioDraft {
  name: string;
  fps?: number;
  states: Partial<Record<PetState, StudioStateSource>>;
}

export interface PetNativeBuildState {
  mode: 'sheet' | 'frames';
  path?: string;
  paths?: string[];
  columns?: number | null;
  rows?: number | null;
}

export interface PetPackBuildRequest {
  name: string;
  slug: string;
  fps: number;
  states: Partial<Record<PetState, PetNativeBuildState>>;
}

export interface PetLibraryEntry {
  id: string;
  name: string;
  version: string;
  fps: number;
  sizeBytes: number;
  active: boolean;
  sheetCount: number;
  badge: string;
}

export interface PetActiveState {
  mode: PetBubbleMode;
  packId: string;
  packName: string;
}

export interface PetPackImportResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  pack?: PetLibraryEntry;
  mode?: PetBubbleMode;
}

export interface PetPackBuildResult {
  ok: boolean;
  error?: string;
  pack?: PetLibraryEntry;
  manifest?: PetPackManifest;
}

export interface PetZipExportResult {
  ok: boolean;
  error?: string;
  path?: string;
  shared?: boolean;
}

export type StudioPreview =
  | {
      ok: true;
      manifest: PetPackManifest;
      request: PetPackBuildRequest;
    }
  | {ok: false; error: string};

interface PetPackNative {
  importPetPackZip(): Promise<string | null>;
  listPetPacks(): Promise<string>;
  getPetActive(): Promise<string>;
  setPetMode(mode: string): Promise<boolean>;
  activatePetPack(packId: string): Promise<boolean>;
  deletePetPack(packId: string): Promise<boolean>;
  getPetStore(packId: string): Promise<string>;
  pickPetPng(multiple: boolean): Promise<string>;
  buildPetPack(requestJson: string): Promise<string>;
  exportPetPackZip(packId: string): Promise<string>;
}

function getNative(): PetPackNative | null {
  return (
    (NativeModules.FloatingAssistantModule as PetPackNative | undefined) ??
    null
  );
}

function parseJson<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) {
    return fallback;
  }
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message) {
    return error.message;
  }
  if (typeof error === 'string' && error) {
    return error;
  }
  return fallback;
}

function gridForFrames(
  images: StudioPng[],
  columns?: number | null,
): {columns: number; rows: number; frames: number; frameWidth: number; frameHeight: number} | null {
  if (images.length === 0) {
    return null;
  }
  const maxWidth = Math.max(...images.map(image => image.width || 0));
  const maxHeight = Math.max(...images.map(image => image.height || 0));
  if (maxWidth <= 0 || maxHeight <= 0) {
    return null;
  }
  const count = images.length;
  const wantedCols =
    columns && Number.isFinite(columns) && columns > 0
      ? Math.min(count, Math.round(columns))
      : count;
  const cols = Math.max(1, wantedCols);
  return {
    columns: cols,
    rows: Math.ceil(count / cols),
    frames: count,
    frameWidth: Math.min(PET_MAX_FRAME_PX, maxWidth),
    frameHeight: Math.min(PET_MAX_FRAME_PX, maxHeight),
  };
}

/**
 * Validate a studio draft and build both the canonical manifest and the
 * native build request. Unpicked states reuse `idle_sheet.png`; idle itself
 * is required.
 */
export function previewStudioManifest(draft: PetStudioDraft): StudioPreview {
  const name = String(draft.name ?? '').trim();
  if (name.length < 1) {
    return {ok: false, error: 'Enter a pet name first.'};
  }
  const slug = slugifyPetName(name);
  if (!isValidPetSlug(slug)) {
    return {ok: false, error: 'Pet name needs at least one letter or digit.'};
  }
  const fps = clampPetFps(draft.fps ?? PET_DEFAULT_FPS);
  const sources = draft.states ?? {};
  if (!sources.idle) {
    return {ok: false, error: 'Add an idle sheet or frames for the idle state.'};
  }
  const sheetInputs: Partial<Record<PetState, PetSheetGridSize>> = {};
  const requestStates: Partial<
    Record<PetState, PetNativeBuildState>
  > = {};

  for (const state of PET_STATES) {
    const source = sources[state];
    if (!source) {
      continue;
    }
    if (source.kind === 'sheet') {
      if (!source.image || !source.image.path) {
        return {ok: false, error: `Pick a sheet PNG for ${state}.`};
      }
      const detected = detectSheetGrid(
        source.image.width,
        source.image.height,
        source.columns,
        source.rows,
      );
      if (!detected.ok) {
        return {ok: false, error: `${state}: ${detected.error}`};
      }
      sheetInputs[state] = {
        ...detected.grid,
        fps,
      };
      requestStates[state] = {
        mode: 'sheet',
        path: source.image.path,
        columns: detected.grid.columns,
        rows: detected.grid.rows,
      };
      continue;
    }
    const images = source.images ?? [];
    if (images.length === 0) {
      return {ok: false, error: `Pick at least one frame PNG for ${state}.`};
    }
    if (images.some(image => !image.path)) {
      return {ok: false, error: `A frame PNG for ${state} is missing.`};
    }
    const grid = gridForFrames(images, source.columns);
    if (!grid) {
      return {ok: false, error: `${state}: frames have no usable size.`};
    }
    sheetInputs[state] = {...grid, fps};
    requestStates[state] = {
      mode: 'frames',
      paths: images.map(image => image.path),
      columns: grid.columns,
    };
  }

  try {
    const manifest = buildPackJson({name, slug, fps, states: sheetInputs});
    return {
      ok: true,
      manifest,
      request: {name, slug, fps, states: requestStates},
    };
  } catch (error) {
    return {ok: false, error: errorMessage(error, 'Could not build the pack.')};
  }
}

/** Short description of one state row in the studio. */
export function describeStateSource(
  source: StudioStateSource | undefined,
): string {
  if (!source) {
    return 'Falls back to idle_sheet.png';
  }
  if (source.kind === 'sheet') {
    return `${source.image.name} · ${source.image.width}x${source.image.height}`;
  }
  const count = source.images.length;
  return `${count} frame PNG${count === 1 ? '' : 's'} · stitched into one sheet`;
}

export function isPetBubbleMode(value: unknown): value is PetBubbleMode {
  return (
    typeof value === 'string' &&
    (PET_BUBBLE_MODES as readonly string[]).includes(value)
  );
}

function asEntry(raw: unknown): PetLibraryEntry | null {
  if (!raw || typeof raw !== 'object') {
    return null;
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== 'string' || typeof record.name !== 'string') {
    return null;
  }
  return {
    id: record.id,
    name: record.name,
    version: typeof record.version === 'string' ? record.version : '1.0',
    fps: typeof record.fps === 'number' ? record.fps : PET_DEFAULT_FPS,
    sizeBytes: typeof record.sizeBytes === 'number' ? record.sizeBytes : 0,
    active: record.active === true,
    sheetCount: typeof record.sheetCount === 'number' ? record.sheetCount : 0,
    badge: typeof record.badge === 'string' ? record.badge : '',
  };
}

function parseActive(raw: unknown): PetActiveState {
  const record =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const mode = isPetBubbleMode(record.mode) ? record.mode : 'ring';
  return {
    mode,
    packId: typeof record.packId === 'string' ? record.packId : '',
    packName: typeof record.packName === 'string' ? record.packName : '',
  };
}

export const petPackManager = {
  /** Let the user pick a `.zip` pack, validate it in staging and install it. */
  async importZip(): Promise<PetPackImportResult> {
    const native = getNative();
    if (!native) {
      return {ok: false, error: 'Rebuild the Android app to import a pet pack.'};
    }
    try {
      const raw = await native.importPetPackZip();
      if (!raw) {
        return {ok: false, cancelled: true};
      }
      const parsed = parseJson<Record<string, unknown> | null>(raw, null);
      if (!parsed) {
        return {ok: false, error: 'The importer returned no answer.'};
      }
      if (parsed.ok !== true) {
        return {
          ok: false,
          error:
            typeof parsed.error === 'string'
              ? parsed.error
              : 'This pack could not be imported.',
        };
      }
      const pack = asEntry(parsed.pack) ?? undefined;
      return {
        ok: true,
        pack,
        mode: isPetBubbleMode(parsed.mode) ? parsed.mode : 'pack',
      };
    } catch (error) {
      return {
        ok: false,
        error: errorMessage(error, 'Could not import the pet pack.'),
      };
    }
  },

  async listPacks(): Promise<PetLibraryEntry[]> {
    const native = getNative();
    if (!native) {
      return [];
    }
    try {
      const raw = await native.listPetPacks();
      const parsed = parseJson<unknown>(raw, []);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed
        .map(asEntry)
        .filter((entry): entry is PetLibraryEntry => entry !== null);
    } catch {
      return [];
    }
  },

  async getActive(): Promise<PetActiveState> {
    const native = getNative();
    if (!native) {
      return {mode: 'ring', packId: '', packName: ''};
    }
    try {
      return parseActive(parseJson<unknown>(await native.getPetActive(), {}));
    } catch {
      return {mode: 'ring', packId: '', packName: ''};
    }
  },

  async setMode(mode: PetBubbleMode): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.setPetMode(mode);
    } catch {
      return false;
    }
  },

  async activate(packId: string): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.activatePetPack(packId);
    } catch {
      return false;
    }
  },

  async remove(packId: string): Promise<boolean> {
    const native = getNative();
    if (!native) {
      return false;
    }
    try {
      return await native.deletePetPack(packId);
    } catch {
      return false;
    }
  },

  /** Raw `store.json` object of a pack, including offline bonding stats. */
  async getStore(packId: string): Promise<Record<string, unknown> | null> {
    const native = getNative();
    if (!native || !packId) {
      return null;
    }
    try {
      return parseJson<Record<string, unknown> | null>(
        await native.getPetStore(packId),
        null,
      );
    } catch {
      return null;
    }
  },

  /** Pick one sheet PNG or several frame PNGs from the phone. */
  async pickPng(multiple: boolean): Promise<StudioPng[]> {
    const native = getNative();
    if (!native) {
      return [];
    }
    try {
      const parsed = parseJson<unknown>(
        await native.pickPetPng(multiple),
        [],
      );
      if (!Array.isArray(parsed)) {
        return [];
      }
      const images: StudioPng[] = [];
      for (const item of parsed) {
        if (!item || typeof item !== 'object') {
          continue;
        }
        const record = item as Record<string, unknown>;
        if (
          typeof record.path !== 'string' ||
          typeof record.width !== 'number' ||
          typeof record.height !== 'number'
        ) {
          continue;
        }
        images.push({
          id: typeof record.id === 'string' ? record.id : record.path,
          name: typeof record.name === 'string' ? record.name : 'image.png',
          path: record.path,
          width: record.width,
          height: record.height,
          bytes: typeof record.bytes === 'number' ? record.bytes : 0,
        });
      }
      return images;
    } catch {
      return [];
    }
  },

  /** Stitch sheets, write the manifest and install the pack atomically. */
  async buildPack(
    request: PetPackBuildRequest,
  ): Promise<PetPackBuildResult> {
    const native = getNative();
    if (!native) {
      return {ok: false, error: 'Rebuild the Android app to build a pet pack.'};
    }
    try {
      const raw = await native.buildPetPack(JSON.stringify(request));
      const parsed = parseJson<Record<string, unknown> | null>(raw, null);
      if (!parsed) {
        return {ok: false, error: 'The builder returned no answer.'};
      }
      if (parsed.ok !== true) {
        return {
          ok: false,
          error:
            typeof parsed.error === 'string'
              ? parsed.error
              : 'Could not build the pet pack.',
        };
      }
      return {
        ok: true,
        pack: asEntry(parsed.pack) ?? undefined,
        manifest:
          parsed.manifest && typeof parsed.manifest === 'object'
            ? (parsed.manifest as PetPackManifest)
            : undefined,
      };
    } catch (error) {
      return {
        ok: false,
        error: errorMessage(error, 'Could not build the pet pack.'),
      };
    }
  },

  /** Zip `pets/<id>/` into `<id>-pack.zip` and open the share sheet. */
  async exportZip(packId: string): Promise<PetZipExportResult> {
    const native = getNative();
    if (!native) {
      return {ok: false, error: 'Rebuild the Android app to export a pack.'};
    }
    try {
      const raw = await native.exportPetPackZip(packId);
      const parsed = parseJson<Record<string, unknown> | null>(raw, null);
      if (!parsed) {
        return {ok: false, error: 'The exporter returned no answer.'};
      }
      if (parsed.ok !== true) {
        return {
          ok: false,
          error:
            typeof parsed.error === 'string'
              ? parsed.error
              : 'Could not export the pack.',
        };
      }
      return {
        ok: true,
        path: typeof parsed.path === 'string' ? parsed.path : undefined,
        shared: parsed.shared === true,
      };
    } catch (error) {
      return {
        ok: false,
        error: errorMessage(error, 'Could not export the pack.'),
      };
    }
  },
};

/** State rows for the studio UI, in the same order as the 12 sheets. */
export const PET_STUDIO_ROWS: ReadonlyArray<{
  state: PetState;
  label: string;
  sheet: string;
}> = PET_STATES.map(state => ({
  state,
  label: PET_STATE_LABELS[state],
  sheet: PET_STATE_SHEETS[state],
}));

// Re-export the pure helpers that the studio and tests use together.
export {
  buildPackJson,
  detectSheetGrid,
  petPackExportEntries,
  petPackLayout,
  resolveStateSheet,
  slugifyPetName,
  validatePackJson,
  validateSheetPng,
} from './petPackTypes';
export type {
  PetPackManifest,
  PetState,
  PetStateSheet,
} from './petPackTypes';
