/** Small helpers for OpenAI-compatible SSE streams and JSON replies. */

export interface SseParser {
  push(chunk: string): void;
  flush(): void;
}

/**
 * Incremental Server-Sent Events parser. Handles chunks split at any byte
 * boundary, CRLF line endings, comments and multi-line data fields.
 */
export function createSseParser(onData: (data: string) => void): SseParser {
  let buffer = '';
  let dataLines: string[] = [];

  const dispatch = (): void => {
    if (dataLines.length === 0) {
      return;
    }
    const data = dataLines.join('\n');
    dataLines = [];
    onData(data);
  };

  const processLine = (line: string): void => {
    if (line === '') {
      dispatch();
      return;
    }
    if (line.startsWith(':')) {
      return;
    }
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }
    if (field === 'data') {
      dataLines.push(value);
    }
  };

  return {
    push(chunk: string): void {
      buffer += chunk;
      let newlineIndex = buffer.indexOf('\n');
      while (newlineIndex !== -1) {
        let line = buffer.slice(0, newlineIndex);
        buffer = buffer.slice(newlineIndex + 1);
        if (line.endsWith('\r')) {
          line = line.slice(0, -1);
        }
        processLine(line);
        newlineIndex = buffer.indexOf('\n');
      }
    },
    flush(): void {
      if (buffer.length > 0) {
        let line = buffer;
        buffer = '';
        if (line.endsWith('\r')) {
          line = line.slice(0, -1);
        }
        processLine(line);
      }
      dispatch();
    },
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return null;
}

/** Read error.message from a provider JSON payload. */
export function extractPayloadError(payload: unknown): string | null {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }
  const error = record.error;
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  const errorRecord = asRecord(error);
  if (errorRecord && typeof errorRecord.message === 'string' && errorRecord.message.trim()) {
    return errorRecord.message.trim();
  }
  if (typeof record.detail === 'string' && record.detail.trim()) {
    return record.detail.trim();
  }
  return null;
}

function firstChoice(payload: unknown): Record<string, unknown> | null {
  const record = asRecord(payload);
  if (!record) {
    return null;
  }
  const choices = record.choices;
  if (!Array.isArray(choices) || choices.length === 0) {
    return null;
  }
  return asRecord(choices[0]);
}

/** Text delta from a streaming chunk, or message text from a full reply. */
export function extractDeltaContent(payload: unknown): string {
  const record = asRecord(payload);
  if (!record) {
    return '';
  }
  // Anthropic streaming: {"type":"content_block_delta","delta":{"type":"text_delta","text":"..."}}
  if (record.type === 'content_block_delta') {
    const anthropicDelta = asRecord(record.delta);
    if (anthropicDelta && typeof anthropicDelta.text === 'string') {
      return anthropicDelta.text;
    }
    return '';
  }
  // Anthropic full reply: {"content":[{"type":"text","text":"..."}]}
  if (Array.isArray(record.content)) {
    const parts: string[] = [];
    for (const block of record.content) {
      const blockRecord = asRecord(block);
      if (blockRecord && typeof blockRecord.text === 'string') {
        parts.push(blockRecord.text);
      }
    }
    return parts.join('');
  }
  const choice = firstChoice(payload);
  if (!choice) {
    return '';
  }
  const delta = asRecord(choice.delta);
  if (delta && typeof delta.content === 'string') {
    return delta.content;
  }
  const message = asRecord(choice.message);
  if (message && typeof message.content === 'string') {
    return message.content;
  }
  if (typeof choice.text === 'string') {
    return choice.text;
  }
  return '';
}

export function extractPayloadContent(payload: unknown): string {
  return extractDeltaContent(payload);
}

export interface ParsedSseData {
  done: boolean;
  content: string;
  error?: string;
}

/** Parse one SSE data field from an OpenAI-compatible stream. */
export function parseSseData(data: string): ParsedSseData {
  const trimmed = data.trim();
  if (!trimmed) {
    return { done: false, content: '' };
  }
  if (trimmed === '[DONE]') {
    return { done: true, content: '' };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    return { done: false, content: '' };
  }
  const error = extractPayloadError(payload);
  if (error) {
    return { done: false, content: '', error };
  }
  return { done: false, content: extractDeltaContent(payload) };
}
