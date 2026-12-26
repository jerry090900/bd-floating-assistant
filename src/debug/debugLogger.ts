/**
 * Release-accessible debug logger.
 *
 * Every entry goes to a 500-line ring buffer (fast to render) and, after a
 * short debounce, to `filesDir/floating-debug.log` on the phone. Secrets are
 * redacted before they are stored, so a shared log file never leaks an API key.
 *
 * This module has no UI and no React import: `src/assistants/`, `src/personas/`,
 * `src/web/` and `src/floating/` never import it.
 */

/** Tags used by both the overlay (Kotlin) and the app (JS). */
export const DEBUG_LOG_TAGS = [
  '[BOOT]',
  '[PACK]',
  '[OVERLAY]',
  '[MODEL]',
  '[WEB]',
  '[AGENT]',
  '[ERR]',
  '[DIAG]',
] as const;

export type DebugLogTag = (typeof DEBUG_LOG_TAGS)[number];

/** One tap filter on the Debug Logs screen. */
export const QUICK_FILTERS = ['All', ...DEBUG_LOG_TAGS] as const;

export type QuickFilter = (typeof QUICK_FILTERS)[number];

/** Newest 500 entries stay in memory: enough to debug, small on 8 GB RAM. */
export const MAX_DEBUG_LOG_ENTRIES = 500;

/** File writes are batched, so a burst of logs is one disk write. */
export const DEBUG_FLUSH_DEBOUNCE_MS = 800;

/** The native sink rotates the file near this size. */
export const MAX_DEBUG_FILE_BYTES = 500 * 1024;

export interface DebugLogEntry {
  id: number;
  time: string;
  tag: string;
  message: string;
}

export interface DebugLogFilter {
  tag: string;
  query: string;
}

/** Native storage for the persistent log file (implemented by the bridge). */
export interface DebugLogSink {
  append(lines: string[]): void | Promise<unknown>;
  clear(): void | Promise<unknown>;
}

/** `HH:MM:SS`, local time, as asked by the debug spec. */
export function formatClock(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(
    date.getSeconds(),
  )}`;
}

/**
 * Mask credentials in one line. Handles `Authorization: ...` headers,
 * `Bearer <token>`, `sk-...` keys, and `apiKey=` / `token=` pairs.
 */
export function redactSecrets(text: string): string {
  return String(text)
    .replace(
      /("authorization"\s*:\s*")([^"]*)(")/gi,
      (_all, start: string, _value: string, end: string) =>
        `${start}[redacted]${end}`,
    )
    .replace(
      /\b(authorization\s*:\s*)([^\r\n]+)/gi,
      (_all, start: string) => `${start}[redacted]`,
    )
    .replace(
      /\b(bearer)\s+[A-Za-z0-9\-._~+/]{4,}=*/gi,
      (_all, scheme: string) => `${scheme} [redacted]`,
    )
    .replace(/\bsk-[A-Za-z0-9_-]{3,}/g, 'sk-[redacted]')
    .replace(
      /\b(api[_-]?key)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&"'}]+)/gi,
      (_all, name: string, separator: string, value: string) =>
        /^["']/.test(value)
          ? `${name}${separator}${value[0]}[redacted]${value[0]}`
          : `${name}${separator}[redacted]`,
    )
    .replace(
      /\b(token)(\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;&"'}]+)/gi,
      (_all, name: string, separator: string, value: string) =>
        /^["']/.test(value)
          ? `${name}${separator}${value[0]}[redacted]${value[0]}`
          : `${name}${separator}[redacted]`,
    );
}

/** One exported line: `HH:MM:SS [TAG] message`. */
export function formatDebugLine(entry: DebugLogEntry): string {
  return `${entry.time} ${entry.tag} ${entry.message}`;
}

function normalizeTag(tag: string): string {
  const raw = String(tag).trim().toUpperCase();
  const clean = raw.startsWith('[') && raw.endsWith(']') ? raw : `[${raw}]`;
  return (DEBUG_LOG_TAGS as readonly string[]).includes(clean) ? clean : '[DIAG]';
}

/** Case-insensitive tag chip plus substring search. */
export function filterDebugEntries(
  entries: DebugLogEntry[],
  filter: DebugLogFilter,
): DebugLogEntry[] {
  const needle = filter.query.trim().toLowerCase();
  return entries.filter(entry => {
    if (filter.tag !== 'All' && entry.tag !== filter.tag) {
      return false;
    }
    return needle === '' || formatDebugLine(entry).toLowerCase().includes(needle);
  });
}

/** Copy filtered stays disabled while there is nothing to copy. */
export function canCopyFiltered(matchCount: number): boolean {
  return matchCount > 0;
}

/** Live match counter under the search box. */
export function matchCountLabel(matched: number, total: number): string {
  return `${matched} / ${total} lines`;
}

export interface DebugLogger {
  log(tag: string, message: string): DebugLogEntry;
  entries(): DebugLogEntry[];
  lines(): string[];
  clear(): void;
  flush(): void;
  setSink(sink: DebugLogSink | null): void;
  subscribe(listener: (entries: DebugLogEntry[]) => void): () => void;
}

export interface DebugLoggerOptions {
  now?: () => Date;
  sink?: DebugLogSink | null;
  flushMs?: number;
}

export function createDebugLogger(
  options: DebugLoggerOptions = {},
): DebugLogger {
  const now = options.now ?? (() => new Date());
  const flushMs = options.flushMs ?? DEBUG_FLUSH_DEBOUNCE_MS;
  let sink: DebugLogSink | null = options.sink ?? null;
  let buffer: DebugLogEntry[] = [];
  let pending: string[] = [];
  let nextId = 1;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const listeners = new Set<(entries: DebugLogEntry[]) => void>();

  const notify = (): void => {
    const snapshot = buffer.slice();
    listeners.forEach(listener => {
      try {
        listener(snapshot);
      } catch {
        // A broken listener must not stop logging.
      }
    });
  };

  const flush = (): void => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    const target = sink;
    if (!target || pending.length === 0) {
      return;
    }
    const batch = pending;
    pending = [];
    try {
      Promise.resolve(target.append(batch)).catch(() => undefined);
    } catch {
      // The ring buffer still holds every line for this session.
    }
  };

  const scheduleFlush = (): void => {
    if (timer !== null) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      flush();
    }, flushMs);
    const handle = timer as unknown as { unref?: () => void };
    if (typeof handle.unref === 'function') {
      handle.unref();
    }
  };

  return {
    log(tag: string, message: string): DebugLogEntry {
      const cleanTag = normalizeTag(tag);
      const safeMessage = redactSecrets(
        typeof message === 'string' ? message : String(message),
      );
      const entry: DebugLogEntry = {
        id: nextId++,
        time: formatClock(now()),
        tag: cleanTag,
        message: safeMessage,
      };
      buffer.push(entry);
      if (buffer.length > MAX_DEBUG_LOG_ENTRIES) {
        buffer = buffer.slice(buffer.length - MAX_DEBUG_LOG_ENTRIES);
      }
      pending.push(formatDebugLine(entry));
      scheduleFlush();
      notify();
      return entry;
    },

    entries(): DebugLogEntry[] {
      return buffer.slice();
    },

    lines(): string[] {
      return buffer.map(formatDebugLine);
    },

    clear(): void {
      buffer = [];
      pending = [];
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      const target = sink;
      if (target) {
        try {
          Promise.resolve(target.clear()).catch(() => undefined);
        } catch {
          // Nothing else to clear.
        }
      }
      notify();
    },

    flush,

    setSink(next: DebugLogSink | null): void {
      sink = next;
    },

    subscribe(listener: (entries: DebugLogEntry[]) => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** App-wide logger: one ring buffer, one file sink. */
export const debugLogger = createDebugLogger();

export function debugLog(tag: string, message: string): DebugLogEntry {
  return debugLogger.log(tag, message);
}

export function debugLogEntries(): DebugLogEntry[] {
  return debugLogger.entries();
}

export function debugLogLines(): string[] {
  return debugLogger.lines();
}

export function clearDebugLog(): void {
  debugLogger.clear();
}

export function flushDebugLog(): void {
  debugLogger.flush();
}

export function attachDebugLogSink(sink: DebugLogSink | null): void {
  debugLogger.setSink(sink);
}

export function subscribeDebugLog(
  listener: (entries: DebugLogEntry[]) => void,
): () => void {
  return debugLogger.subscribe(listener);
}

function stringifyArg(value: unknown, depth = 0): string {
  if (typeof value === 'string') {
    return value;
  }
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`;
  }
  if (value === null || typeof value !== 'object') {
    return String(value);
  }
  if (depth > 2) {
    return '[object]';
  }
  try {
    return JSON.stringify(value);
  } catch {
    return '[object]';
  }
}

let consoleInstalled = false;

/**
 * Capture `console.log`, `console.warn` and `console.error` into the ring
 * buffer. The original console still runs, so Metro and logcat keep working.
 */
export function installDebugConsole(): () => void {
  if (consoleInstalled) {
    return () => undefined;
  }
  consoleInstalled = true;
  const original = {
    log: console.log.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
  };
  const forward = (
    level: 'log' | 'warn' | 'error',
    args: unknown[],
  ): void => {
    const message = args.map(arg => stringifyArg(arg)).join(' ');
    debugLogger.log(level === 'log' ? '[DIAG]' : '[ERR]', `console.${level}: ${message}`);
  };
  console.log = (...args: unknown[]) => {
    forward('log', args);
    original.log(...args);
  };
  console.warn = (...args: unknown[]) => {
    forward('warn', args);
    original.warn(...args);
  };
  console.error = (...args: unknown[]) => {
    forward('error', args);
    original.error(...args);
  };
  return () => {
    console.log = original.log;
    console.warn = original.warn;
    console.error = original.error;
    consoleInstalled = false;
  };
}
