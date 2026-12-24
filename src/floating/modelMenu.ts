/**
 * Compact model dropdown in the floating overlay card.
 *
 * The header shows the active model as plain text with a desktop-style arrow
 * (`gemini-2.5-flash ↓`). A tap opens a small popup under the header that
 * lists every saved provider model and every local `.gguf` model, with a
 * checkmark on the active one. The popup never opens the main app and never
 * resizes the card window.
 *
 * Pure TypeScript, so Jest tests the row list and the tap result. Kotlin
 * mirrors it in `OverlayAssistantCardView` (`showModelList`).
 */

export interface OverlayModelOption {
  /** Stable model id from the host. */
  id: string;
  /** Readable name, for example `gemini-2.5-flash` or `qwen2.5-3b.gguf`. */
  label: string;
}

export interface OverlayModelRow {
  id: string;
  label: string;
  active: boolean;
  /** `✓` on the active row, empty on the others. */
  mark: string;
}

export const MODEL_ACTIVE_MARK = '✓';
export const MODEL_HEADER_ARROW = '↓';
export const MODEL_LABEL_MAX = 34;

/** Plain header text: `Model Name ↓`, trimmed and shortened. */
export function formatModelHeader(
  label: string,
  maxLength: number = MODEL_LABEL_MAX,
): string {
  const clean = String(label ?? '').trim() || 'Model';
  const short =
    clean.length > maxLength ? `${clean.slice(0, maxLength - 1)}…` : clean;
  return `${short} ${MODEL_HEADER_ARROW}`;
}

/**
 * Build the popup rows. Empty entries are dropped, duplicate ids keep the
 * first label, and the active model (by id, else by label) gets the checkmark.
 */
export function buildOverlayModelRows(
  options: readonly OverlayModelOption[],
  activeId: string,
  activeLabel: string = '',
): OverlayModelRow[] {
  const cleanActiveId = String(activeId ?? '').trim();
  const cleanActiveLabel = String(activeLabel ?? '').trim();
  const rows: OverlayModelRow[] = [];
  const seen = new Set<string>();
  for (const option of options) {
    const id = String(option?.id ?? '').trim();
    const label = String(option?.label ?? '').trim();
    if (!id || !label || seen.has(id)) {
      continue;
    }
    seen.add(id);
    const active =
      id === cleanActiveId ||
      (cleanActiveId === '' && label === cleanActiveLabel && !!cleanActiveLabel);
    rows.push({
      id,
      label,
      active,
      mark: active ? MODEL_ACTIVE_MARK : '',
    });
  }
  return rows;
}

/** Label of the checked row, or an empty string when nothing matches. */
export function activeModelLabel(rows: readonly OverlayModelRow[]): string {
  return rows.find(row => row.active)?.label ?? '';
}

/** The model a tap in the popup switches to. Null for an unknown id. */
export function nextModelSelection(
  rows: readonly OverlayModelRow[],
  id: string,
): {id: string; label: string} | null {
  const clean = String(id ?? '').trim();
  if (!clean) {
    return null;
  }
  const row = rows.find(candidate => candidate.id === clean);
  return row ? {id: row.id, label: row.label} : null;
}

/** The popup header line: a count, or the empty-state text. */
export function modelMenuTitle(rows: readonly OverlayModelRow[]): string {
  if (rows.length === 0) {
    return 'No models saved yet';
  }
  return `${rows.length} model${rows.length === 1 ? '' : 's'}`;
}
