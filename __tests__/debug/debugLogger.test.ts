import {
  MAX_DEBUG_LOG_ENTRIES,
  canCopyFiltered,
  clearDebugLog,
  createDebugLogger,
  debugLogger,
  filterDebugEntries,
  formatDebugLine,
  installDebugConsole,
  matchCountLabel,
  redactSecrets,
} from '../../src/debug/debugLogger';

const fixedNow = () => new Date(2026, 0, 2, 3, 4, 5);

describe('debugLogger ring buffer', () => {
  it('keeps only the newest 500 entries', () => {
    const logger = createDebugLogger({ now: fixedNow, flushMs: 10_000 });
    for (let index = 0; index < 620; index += 1) {
      logger.log('[DIAG]', `line ${index}`);
    }
    const entries = logger.entries();
    expect(entries).toHaveLength(MAX_DEBUG_LOG_ENTRIES);
    expect(entries[0].message).toBe('line 120');
    expect(entries[entries.length - 1].message).toBe('line 619');
  });

  it('stamps HH:MM:SS and normalises unknown tags', () => {
    const logger = createDebugLogger({ now: fixedNow });
    const entry = logger.log('pack', 'Rem pack installed');
    expect(entry.time).toBe('03:04:05');
    expect(entry.tag).toBe('[PACK]');
    expect(formatDebugLine(entry)).toBe('03:04:05 [PACK] Rem pack installed');
    expect(logger.log('[CUSTOM]', 'x').tag).toBe('[DIAG]');
  });
});

describe('debugLogger secret redaction', () => {
  it('masks Bearer tokens and Authorization headers', () => {
    const header = redactSecrets('Authorization: Bearer abc123secret');
    expect(header).toBe('Authorization: [redacted]');
    expect(header).not.toContain('abc123secret');

    const json = redactSecrets('{"authorization":"Bearer tok_live_9988"}');
    expect(json).toContain('[redacted]');
    expect(json).not.toContain('tok_live_9988');
  });

  it('masks sk- keys and apiKey/token pairs', () => {
    const line = redactSecrets(
      'key=sk-proj-ABCDEF123456 apiKey=plainvalue token: barevalue',
    );
    expect(line).not.toContain('sk-proj-ABCDEF123456');
    expect(line).not.toContain('plainvalue');
    expect(line).not.toContain('barevalue');
    expect(line).toContain('sk-[redacted]');
    expect(line).toContain('apiKey=[redacted]');
    expect(line).toContain('token: [redacted]');
  });

  it('redacts before the entry is stored or exported', () => {
    const logger = createDebugLogger({ now: fixedNow });
    logger.log('[MODEL]', 'request failed with Bearer sk-live-9999');
    const [entry] = logger.entries();
    expect(entry.message).toContain('Bearer [redacted]');
    expect(logger.lines().join('\n')).not.toContain('sk-live-9999');
  });
});

describe('debugLogger quick filters', () => {
  const logger = createDebugLogger({ now: fixedNow });
  logger.log('[PACK]', 'Rem pack installed');
  logger.log('[PACK]', 'bd-mini pack installed');
  logger.log('[OVERLAY]', 'sprite sheet loaded');
  logger.log('[ERR]', 'network failed');
  const entries = logger.entries();

  it('filters by chip tag', () => {
    const packLines = filterDebugEntries(entries, { tag: '[PACK]', query: '' });
    expect(packLines).toHaveLength(2);
    expect(filterDebugEntries(entries, { tag: 'All', query: '' })).toHaveLength(
      4,
    );
  });

  it('matches the search text without case', () => {
    const matches = filterDebugEntries(entries, {
      tag: 'All',
      query: 'SPRITE',
    });
    expect(matches).toHaveLength(1);
    expect(matches[0].tag).toBe('[OVERLAY]');

    const combined = filterDebugEntries(entries, {
      tag: '[PACK]',
      query: 'bd-mini',
    });
    expect(combined).toHaveLength(1);
  });
});

describe('debugLogger copy state and clear', () => {
  it('disables Copy filtered when there are no matches', () => {
    expect(canCopyFiltered(0)).toBe(false);
    expect(canCopyFiltered(3)).toBe(true);
    expect(matchCountLabel(0, 12)).toBe('0 / 12 lines');
  });

  it('clears the buffer and the persistent file', () => {
    const cleared: boolean[] = [];
    const logger = createDebugLogger({
      now: fixedNow,
      sink: {
        append: () => undefined,
        clear: () => {
          cleared.push(true);
        },
      },
    });
    logger.log('[BOOT]', 'started');
    expect(logger.entries()).toHaveLength(1);
    logger.clear();
    expect(logger.entries()).toHaveLength(0);
    expect(logger.lines()).toHaveLength(0);
    expect(cleared).toEqual([true]);
  });

  it('flushes to the file sink once after the debounce', () => {
    jest.useFakeTimers();
    const batches: string[][] = [];
    const logger = createDebugLogger({
      now: fixedNow,
      flushMs: 800,
      sink: {
        append: lines => {
          batches.push(lines);
        },
        clear: () => undefined,
      },
    });
    logger.log('[PACK]', 'one');
    logger.log('[PACK]', 'two');
    expect(batches).toHaveLength(0);
    jest.advanceTimersByTime(800);
    expect(batches).toHaveLength(1);
    expect(batches[0]).toHaveLength(2);
    jest.useRealTimers();
  });

  it('captures console.error into [ERR] lines', () => {
    const original = console.error;
    const uninstall = installDebugConsole();
    try {
      console.error('boom failed');
    } finally {
      uninstall();
    }
    const last = debugLogger.entries().at(-1);
    expect(last?.tag).toBe('[ERR]');
    expect(last?.message).toContain('boom failed');
    expect(console.error).not.toBe(undefined);
    clearDebugLog();
    expect(debugLogger.entries()).toHaveLength(0);
    // Restore in case install replaced the bound function in this suite.
    console.error = original;
  });
});
