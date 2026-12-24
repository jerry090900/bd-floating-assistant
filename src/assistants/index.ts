/**
 * Assistant packs and the 12-state Rem sprite engine.
 *
 * This folder imports nothing from `src/floating/`, `src/personas/` or
 * `src/web/`, so BD-ai can copy it as a whole.
 */

export {
  BUILT_IN_ASSISTANTS,
  DEFAULT_ASSISTANT,
  DEFAULT_ASSISTANT_HEADER,
  OPTIONAL_ASSISTANT_ID,
  isBuiltInAssistant,
  optionalBuiltInAssistants,
} from './defaults';
export type {BuiltInAssistant, DefaultAssistant} from './defaults';
export {assistantPackManager} from './manager';
export type {AssistantActiveState} from './manager';
export {
  ASSISTANT_IDLE_SLEEP_MS,
  ASSISTANT_TRANSIENT_MS,
  assistantStateFromHost,
  createAssistantStateMachine,
} from './stateMachine';
export type {
  AssistantEvent,
  AssistantHostState,
  AssistantSnapshot,
  AssistantStateMachine,
} from './stateMachine';
export {
  STUDIO_INITIAL_PANEL,
  describeStateSource,
  previewStudioManifest,
  studioPanelAfterAction,
} from './studio';
export type {
  AssistantLibraryEntry,
  AssistantNativeBuildState,
  AssistantPackBuildRequest,
  AssistantPackBuildResult,
  AssistantPackImportResult,
  AssistantStudioDraft,
  AssistantZipExportResult,
  StudioPanel,
  StudioPng,
  StudioPreview,
  StudioStateSource,
} from './studio';
export {
  ASSISTANT_DEFAULT_FPS,
  ASSISTANT_DEFAULT_ID,
  ASSISTANT_DEFAULT_NAME,
  ASSISTANT_LIBRARY_DIR,
  ASSISTANT_MAX_FPS,
  ASSISTANT_MAX_FRAME_PX,
  ASSISTANT_PACK_SCHEMA,
  ASSISTANT_STATES,
  ASSISTANT_STATE_LABELS,
  ASSISTANT_STATE_SHEETS,
  assistantPackExportEntries,
  assistantPackLayout,
  buildPackJson,
  clampAssistantFps,
  detectPackRoot,
  detectSheetGrid,
  isIgnoredZipEntry,
  isValidAssistantSlug,
  isValidSheetFile,
  parsePngHeader,
  resolveStateSheet,
  slugifyAssistantName,
  validatePackJson,
  validateSheetPng,
} from './types';
export type {
  AssistantPackManifest,
  AssistantState,
  AssistantStateSheet,
  PackValidationResult,
  PngHeader,
  ResolvedStateSheet,
  SheetGrid,
} from './types';
