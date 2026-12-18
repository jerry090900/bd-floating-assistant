export type FloatingApiErrorCode =
  | 'missing_settings'
  | 'invalid_url'
  | 'auth'
  | 'rate_limit'
  | 'not_found'
  | 'bad_request'
  | 'server'
  | 'http'
  | 'network'
  | 'timeout'
  | 'aborted'
  | 'empty_reply'
  | 'bad_response'
  | 'unknown';

export interface FloatingApiErrorOptions {
  status?: number;
  detail?: string;
}

export class FloatingApiError extends Error {
  readonly code: FloatingApiErrorCode;
  readonly status?: number;
  readonly detail?: string;

  constructor(
    code: FloatingApiErrorCode,
    message: string,
    options: FloatingApiErrorOptions = {},
  ) {
    super(message);
    this.name = 'FloatingApiError';
    this.code = code;
    this.status = options.status;
    this.detail = options.detail;
    Object.setPrototypeOf(this, FloatingApiError.prototype);
  }
}

function truncate(text: string, maxLength: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLength) {
    return clean;
  }
  return `${clean.slice(0, maxLength - 1).trimEnd()}…`;
}

/** Pull a readable message out of a provider error body. */
export function extractProviderMessage(body: string): string | null {
  const clean = body.trim();
  if (!clean) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(clean);
    if (parsed && typeof parsed === 'object') {
      const record = parsed as Record<string, unknown>;
      const error = record.error;
      if (typeof error === 'string' && error.trim()) {
        return truncate(error, 220);
      }
      if (error && typeof error === 'object') {
        const errorRecord = error as Record<string, unknown>;
        if (typeof errorRecord.message === 'string' && errorRecord.message.trim()) {
          return truncate(errorRecord.message, 220);
        }
      }
      if (typeof record.message === 'string' && record.message.trim()) {
        return truncate(record.message, 220);
      }
      if (typeof record.detail === 'string' && record.detail.trim()) {
        return truncate(record.detail, 220);
      }
    }
  } catch {
    // Not JSON: fall through to plain text.
  }
  if (clean.startsWith('<')) {
    return null;
  }
  return truncate(clean, 220);
}

export function classifyHttpStatus(
  status: number,
  body = '',
): FloatingApiError {
  const detail = extractProviderMessage(body) ?? undefined;
  const suffix = detail ? ` ${detail}` : '';
  if (status === 401 || status === 403) {
    return new FloatingApiError(
      'auth',
      `Invalid API key or access denied. Check the key in Settings.${
        detail ? ` Provider said: ${detail}` : ''
      }`,
      { status, detail },
    );
  }
  if (status === 404) {
    return new FloatingApiError(
      'not_found',
      `Endpoint or model not found (404). Check the Base URL and model name.${
        detail ? ` Provider said: ${detail}` : ''
      }`,
      { status, detail },
    );
  }
  if (status === 429) {
    return new FloatingApiError(
      'rate_limit',
      'Rate limit or quota reached (429). Wait a moment or check your provider credits.',
      { status, detail },
    );
  }
  if (status === 400 || status === 422) {
    return new FloatingApiError(
      'bad_request',
      `The provider rejected the request (${status}).${suffix}`,
      { status, detail },
    );
  }
  if (status >= 500) {
    return new FloatingApiError(
      'server',
      `The provider had a server error (${status}). Try again.`,
      { status, detail },
    );
  }
  return new FloatingApiError(
    'http',
    `The request failed (${status}).${suffix}`,
    { status, detail },
  );
}

export function mapTransportError(error: unknown): FloatingApiError {
  if (error instanceof FloatingApiError) {
    return error;
  }
  const name =
    error && typeof error === 'object'
      ? String((error as { name?: unknown }).name ?? '')
      : '';
  const message =
    error instanceof Error ? error.message : String(error ?? '');
  const lower = message.toLowerCase();
  if (name === 'AbortError' || lower.includes('aborted')) {
    return new FloatingApiError('aborted', 'Stopped.');
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return new FloatingApiError(
      'timeout',
      'The request timed out. Try again.',
    );
  }
  return new FloatingApiError(
    'network',
    'Network error. Check your connection and the Base URL.',
  );
}

export function isAbortError(error: unknown): boolean {
  return error instanceof FloatingApiError && error.code === 'aborted';
}

export function friendlyErrorMessage(error: unknown): string {
  if (error instanceof FloatingApiError) {
    return error.message;
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (!message) {
      return 'Something went wrong. Try again.';
    }
    const lower = message.toLowerCase();
    if (lower.includes('network request failed') || lower.includes('failed to fetch')) {
      return 'Network error. Check your connection and the Base URL.';
    }
    return message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  return 'Something went wrong. Try again.';
}
