/**
 * Assistant Studio draft validation and the native build request.
 *
 * Pure TypeScript (no React Native import), so Jest can check the guided PNG
 * creator without Android. Kotlin `AssistantPackManager.buildFromStudio`
 * stitches the sheets and installs the pack atomically.
 */

import {
  ASSISTANT_DEFAULT_FPS,
  ASSISTANT_MAX_FRAME_PX,
  ASSISTANT_STATES,
  buildPackJson,
  clampAssistantFps,
  detectSheetGrid,
  isValidAssistantSlug,
  slugifyAssistantName,
  type AssistantPackManifest,
  type AssistantState,
  type PackSheetInput,
} from './types';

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

/** Which Studio panel is open. Home is always the first screen. */
export type StudioPanel = 'home' | 'creator';

/** The main Studio screen: hero card, My Assistants and + Add Assistant. */
export const STUDIO_INITIAL_PANEL: StudioPanel = 'home';

/**
 * Panel after one action. The 12-slot PNG grid stays hidden until the user
 * opens `+ Add Assistant -> Create From PNGs`.
 */
export function studioPanelAfterAction(
  action: 'import-zip' | 'create-pngs' | 'close',
): StudioPanel {
  return action === 'create-pngs' ? 'creator' : 'home';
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

export interface AssistantStudioDraft {
  name: string;
  fps?: number;
  states: Partial<Record<AssistantState, StudioStateSource>>;
}

export interface AssistantNativeBuildState {
  mode: 'sheet' | 'frames';
  path?: string;
  paths?: string[];
  columns?: number | null;
  rows?: number | null;
}

export interface AssistantPackBuildRequest {
  name: string;
  slug: string;
  fps: number;
  states: Partial<Record<AssistantState, AssistantNativeBuildState>>;
}

export type StudioPreview =
  | {
      ok: true;
      manifest: AssistantPackManifest;
      request: AssistantPackBuildRequest;
    }
  | { ok: false; error: string };

export interface AssistantLibraryEntry {
  id: string;
  name: string;
  version: string;
  fps: number;
  sizeBytes: number;
  active: boolean;
  sheetCount: number;
}

export interface AssistantPackImportResult {
  ok: boolean;
  cancelled?: boolean;
  error?: string;
  pack?: AssistantLibraryEntry;
}

export interface AssistantPackBuildResult {
  ok: boolean;
  error?: string;
  pack?: AssistantLibraryEntry;
  manifest?: AssistantPackManifest;
}

export interface AssistantZipExportResult {
  ok: boolean;
  error?: string;
  path?: string;
  shared?: boolean;
}

function errorText(error: unknown, fallback: string): string {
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
): { columns: number; rows: number; frames: number; frameWidth: number; frameHeight: number } | null {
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
    frameWidth: Math.min(ASSISTANT_MAX_FRAME_PX, maxWidth),
    frameHeight: Math.min(ASSISTANT_MAX_FRAME_PX, maxHeight),
  };
}

/**
 * Validate a studio draft and build both the canonical manifest and the
 * native build request. Only `idle` is required; every untouched state falls
 * back to `idle_sheet.png`.
 */
export function previewStudioManifest(
  draft: AssistantStudioDraft,
): StudioPreview {
  const name = String(draft.name ?? '').trim();
  if (name.length < 1) {
    return { ok: false, error: 'Enter an assistant name first.' };
  }
  const slug = slugifyAssistantName(name);
  if (!isValidAssistantSlug(slug)) {
    return { ok: false, error: 'Assistant name needs at least one letter or digit.' };
  }
  const fps = clampAssistantFps(draft.fps ?? ASSISTANT_DEFAULT_FPS);
  const sources = draft.states ?? {};
  if (!sources.idle) {
    return { ok: false, error: 'Add an idle image for the Idle state.' };
  }
  const sheetInputs: Partial<Record<AssistantState, PackSheetInput>> = {};
  const requestStates: Partial<
    Record<AssistantState, AssistantNativeBuildState>
  > = {};

  for (const state of ASSISTANT_STATES) {
    const source = sources[state];
    if (!source) {
      continue;
    }
    if (source.kind === 'sheet') {
      if (!source.image || !source.image.path) {
        return { ok: false, error: `Pick a sheet PNG for ${state}.` };
      }
      const detected = detectSheetGrid(
        source.image.width,
        source.image.height,
        source.columns,
        source.rows,
      );
      if (!detected.ok) {
        return { ok: false, error: `${state}: ${detected.error}` };
      }
      sheetInputs[state] = { ...detected.grid, fps };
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
      return { ok: false, error: `Pick at least one frame PNG for ${state}.` };
    }
    if (images.some(image => !image.path)) {
      return { ok: false, error: `A frame PNG for ${state} is missing.` };
    }
    const grid = gridForFrames(images, source.columns);
    if (!grid) {
      return { ok: false, error: `${state}: frames have no usable size.` };
    }
    sheetInputs[state] = { ...grid, fps };
    requestStates[state] = {
      mode: 'frames',
      paths: images.map(image => image.path),
      columns: grid.columns,
    };
  }

  try {
    const manifest = buildPackJson({ name, slug, fps, states: sheetInputs });
    return {
      ok: true,
      manifest,
      request: { name, slug, fps, states: requestStates },
    };
  } catch (error) {
    return { ok: false, error: errorText(error, 'Could not build the pack.') };
  }
}

/** Short description of one state row in the studio. */
export function describeStateSource(
  source: StudioStateSource | undefined,
): string {
  if (!source) {
    return 'Uses the Idle image';
  }
  if (source.kind === 'sheet') {
    return `${source.image.name} · ${source.image.width}x${source.image.height}`;
  }
  const count = source.images.length;
  return `${count} image${count === 1 ? '' : 's'} · one sheet`;
}
