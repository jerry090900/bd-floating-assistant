/**
 * Assistant pack manager: the JS side of import, studio build, activation and
 * `.zip` export. File work stays in Kotlin (`AssistantPackManager.kt`); this
 * module parses the native answers and keeps every failure as data so a
 * corrupt pack never crashes the overlay.
 */

import {NativeModules} from 'react-native';
import {
  ASSISTANT_DEFAULT_FPS,
  type AssistantPackManifest,
} from './types';
import type {
  AssistantLibraryEntry,
  AssistantPackBuildRequest,
  AssistantPackBuildResult,
  AssistantPackImportResult,
  AssistantZipExportResult,
  StudioPng,
} from './studio';

export interface AssistantActiveState {
  packId: string;
  packName: string;
}

interface AssistantPackNative {
  importAssistantPackZip(): Promise<string | null>;
  pickAssistantPng(multiple: boolean): Promise<string>;
  listAssistantPacks(): Promise<string>;
  getAssistantActive(): Promise<string>;
  activateAssistantPack(packId: string): Promise<boolean>;
  deleteAssistantPack(packId: string): Promise<boolean>;
  getAssistantStore(packId: string): Promise<string>;
  buildAssistantPack(requestJson: string): Promise<string>;
  exportAssistantPackZip(packId: string): Promise<string>;
}

function getNative(): AssistantPackNative | null {
  return (
    (NativeModules.FloatingAssistantModule as AssistantPackNative | undefined) ??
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

function asEntry(raw: unknown): AssistantLibraryEntry | null {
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
    fps: typeof record.fps === 'number' ? record.fps : ASSISTANT_DEFAULT_FPS,
    sizeBytes: typeof record.sizeBytes === 'number' ? record.sizeBytes : 0,
    active: record.active === true,
    sheetCount: typeof record.sheetCount === 'number' ? record.sheetCount : 0,
  };
}

export const assistantPackManager = {
  /** Let the user pick a `.zip` pack, validate it and install it. */
  async importZip(): Promise<AssistantPackImportResult> {
    const native = getNative();
    if (!native) {
      return {ok: false, error: 'Rebuild the Android app to import an assistant pack.'};
    }
    try {
      const raw = await native.importAssistantPackZip();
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
      return {ok: true, pack: asEntry(parsed.pack) ?? undefined};
    } catch (error) {
      return {
        ok: false,
        error: errorMessage(error, 'Could not import the assistant pack.'),
      };
    }
  },

  async listPacks(): Promise<AssistantLibraryEntry[]> {
    const native = getNative();
    if (!native) {
      return [];
    }
    try {
      const parsed = parseJson<unknown>(await native.listAssistantPacks(), []);
      if (!Array.isArray(parsed)) {
        return [];
      }
      return parsed
        .map(asEntry)
        .filter((entry): entry is AssistantLibraryEntry => entry !== null);
    } catch {
      return [];
    }
  },

  async getActive(): Promise<AssistantActiveState> {
    const native = getNative();
    if (!native) {
      return {packId: '', packName: ''};
    }
    try {
      const raw = parseJson<Record<string, unknown>>(
        await native.getAssistantActive(),
        {},
      );
      return {
        packId: typeof raw.packId === 'string' ? raw.packId : '',
        packName: typeof raw.packName === 'string' ? raw.packName : '',
      };
    } catch {
      return {packId: '', packName: ''};
    }
  },

  async activate(packId: string): Promise<boolean> {
    const native = getNative();
    if (!native || !packId) {
      return false;
    }
    try {
      return await native.activateAssistantPack(packId);
    } catch {
      return false;
    }
  },

  async remove(packId: string): Promise<boolean> {
    const native = getNative();
    if (!native || !packId) {
      return false;
    }
    try {
      return await native.deleteAssistantPack(packId);
    } catch {
      return false;
    }
  },

  /** Raw `store.json` object of a pack. */
  async getStore(packId: string): Promise<Record<string, unknown> | null> {
    const native = getNative();
    if (!native || !packId) {
      return null;
    }
    try {
      return parseJson<Record<string, unknown> | null>(
        await native.getAssistantStore(packId),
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
        await native.pickAssistantPng(multiple),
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
    request: AssistantPackBuildRequest,
  ): Promise<AssistantPackBuildResult> {
    const native = getNative();
    if (!native) {
      return {ok: false, error: 'Rebuild the Android app to save an assistant pack.'};
    }
    try {
      const raw = await native.buildAssistantPack(JSON.stringify(request));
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
              : 'Could not save the assistant pack.',
        };
      }
      return {
        ok: true,
        pack: asEntry(parsed.pack) ?? undefined,
        manifest:
          parsed.manifest && typeof parsed.manifest === 'object'
            ? (parsed.manifest as AssistantPackManifest)
            : undefined,
      };
    } catch (error) {
      return {
        ok: false,
        error: errorMessage(error, 'Could not save the assistant pack.'),
      };
    }
  },

  /** Zip `assistants/<id>/` into `<id>-pack.zip` and open the share sheet. */
  async exportZip(packId: string): Promise<AssistantZipExportResult> {
    const native = getNative();
    if (!native) {
      return {ok: false, error: 'Rebuild the Android app to export an assistant pack.'};
    }
    try {
      const raw = await native.exportAssistantPackZip(packId);
      const parsed = parseJson<Record<string, unknown> | null>(raw, null);
      if (!parsed || parsed.ok !== true) {
        return {
          ok: false,
          error:
            typeof parsed?.error === 'string'
              ? parsed.error
              : 'Could not export the .zip file.',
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
        error: errorMessage(error, 'Could not export the .zip file.'),
      };
    }
  },
};
