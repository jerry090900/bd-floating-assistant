/**
 * Live RAM badge for the control screen.
 * Values come from `FloatingAssistantModule.getMemoryInfo()`.
 */

export interface MemoryInfo {
  totalRamMb: number;
  availRamMb: number;
  lowMemory: boolean;
}

export const EMPTY_MEMORY_INFO: MemoryInfo = {
  totalRamMb: 0,
  availRamMb: 0,
  lowMemory: false,
};

function toMb(value: unknown): number {
  const parsed = typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return Math.round(parsed);
}

export function normalizeMemoryInfo(value: unknown): MemoryInfo {
  if (!value || typeof value !== 'object') {
    return { ...EMPTY_MEMORY_INFO };
  }
  const record = value as Record<string, unknown>;
  return {
    totalRamMb: toMb(record.totalRamMb),
    availRamMb: toMb(record.availRamMb),
    lowMemory: record.lowMemory === true,
  };
}

function gb(mb: number): string {
  return (mb / 1024).toFixed(1);
}

/** `RAM: 3.1 / 7.8 GB free` (or `RAM: unknown`). */
export function formatRamBadge(info: MemoryInfo, lowSuffix = ' · low memory'): string {
  const clean = normalizeMemoryInfo(info);
  if (clean.totalRamMb <= 0) {
    return 'RAM: unknown';
  }
  const base = `RAM: ${gb(clean.availRamMb)} / ${gb(clean.totalRamMb)} GB free`;
  return clean.lowMemory ? `${base}${lowSuffix}` : base;
}

/** Used RAM in GB, for the compact percentage line. */
export function usedRamPercent(info: MemoryInfo): number {
  const clean = normalizeMemoryInfo(info);
  if (clean.totalRamMb <= 0) {
    return 0;
  }
  const used = Math.max(0, clean.totalRamMb - clean.availRamMb);
  return Math.round((used / clean.totalRamMb) * 100);
}
