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
  | 'cleartext'
  | 'timeout'
  | 'aborted'
  | 'empty_reply'
  | 'bad_response'
  | 'unknown';

export interface FloatingApiErrorOptions {
  status?: number;
  detail?: string;
  url?: string;
  attemptedUrls?: string[];
}

export class FloatingApiError extends Error {
  readonly code: FloatingApiErrorCode;
  readonly status?: number;
  readonly detail?: string;
  readonly url?: string;
  readonly attemptedUrls?: string[];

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
    this.url = options.url;
    this.attemptedUrls = options.attemptedUrls;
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
        return truncate(error, 300);
      }
      if (error && typeof error === 'object') {
        const errorRecord = error as Record<string, unknown>;
        if (
          typeof errorRecord.message === 'string' &&
          errorRecord.message.trim()
        ) {
          return truncate(errorRecord.message, 300);
        }
        if (typeof errorRecord.type === 'string' && errorRecord.type.trim()) {
          return truncate(errorRecord.type, 300);
        }
      }
      if (typeof record.message === 'string' && record.message.trim()) {
        return truncate(record.message, 300);
      }
      if (typeof record.detail === 'string' && record.detail.trim()) {
        return truncate(record.detail, 300);
      }
    }
  } catch {
    // Not JSON: fall through to plain text.
  }
  if (clean.startsWith('<')) {
    return null;
  }
  return truncate(clean, 300);
}

/**
 * Turn an HTTP failure into a clear, actionable message that includes the
 * exact status, the sanitized URL attempted and the server message.
 */
export function classifyHttpStatus(
  status: number,
  body = '',
  url = '',
): FloatingApiError {
  const detail = extractProviderMessage(body) ?? undefined;
  const urlPart = url ? ` (${url})` : '';
  const said = detail ? ` Server said: ${detail}` : '';
  if (status === 401) {
    return new FloatingApiError(
      'auth',
      `Invalid API key (401)${urlPart}. Check or re-paste the key.${said}`,
      { status, detail, url },
    );
  }
  if (status === 403) {
    return new FloatingApiError(
      'auth',
      `Forbidden (403)${urlPart}. The key has no access, billing is not active, or this model is blocked.${said}`,
      { status, detail, url },
    );
  }
  if (status === 404) {
    return new FloatingApiError(
      'not_found',
      `Wrong Base URL, path or model (404)${urlPart}. Check the Base URL and model ID.${said}`,
      { status, detail, url },
    );
  }
  if (status === 429) {
    return new FloatingApiError(
      'rate_limit',
      `Rate limited (429)${urlPart}. Wait a moment or check your provider credits.${said}`,
      { status, detail, url },
    );
  }
  if (status === 400 || status === 422) {
    return new FloatingApiError(
      'bad_request',
      `The provider rejected the request (${status})${urlPart}.${said}`,
      { status, detail, url },
    );
  }
  if (status >= 500) {
    return new FloatingApiError(
      'server',
      `The provider had a server error (${status})${urlPart}. Try again.${said}`,
      { status, detail, url },
    );
  }
  return new FloatingApiError(
    'http',
    `The request failed (${status})${urlPart}.${said}`,
    { status, detail, url },
  );
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error ?? '');
}

function nameOf(error: unknown): string {
  return error && typeof error === 'object'
    ? String((error as { name?: unknown }).name ?? '')
    : '';
}

export function isCleartextBlockedError(error: unknown): boolean {
  const message = messageOf(error).toLowerCase();
  return (
    message.includes('cleartext') ||
    message.includes('not permitted by network security policy') ||
    message.includes('network security config')
  );
}

export function mapTransportError(
  error: unknown,
  url = '',
): FloatingApiError {
  if (error instanceof FloatingApiError) {
    return error;
  }
  const name = nameOf(error);
  const message = messageOf(error);
  const lower = message.toLowerCase();
  const urlPart = url ? ` (${url})` : '';
  if (name === 'AbortError' || lower.includes('aborted')) {
    return new FloatingApiError('aborted', 'Stopped.');
  }
  if (isCleartextBlockedError(error)) {
    return new FloatingApiError(
      'cleartext',
      `Network / cleartext HTTP blocked${urlPart}. Use https:// for public servers, or add this local IP to network_security_config.xml (localhost, 127.0.0.1 and 10.0.2.2 work out of the box).`,
      { detail: message, url },
    );
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return new FloatingApiError(
      'timeout',
      `Timeout${urlPart}. The provider did not answer in time. Check the Base URL and your connection.`,
      { detail: message, url },
    );
  }
  return new FloatingApiError(
    'network',
    `Network error${urlPart}. Check your connection and the Base URL.`,
    { detail: message, url },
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
    if (isCleartextBlockedError(error)) {
      return mapTransportError(error).message;
    }
    const lower = message.toLowerCase();
    if (
      lower.includes('network request failed') ||
      lower.includes('failed to fetch')
    ) {
      return 'Network error. Check your connection and the Base URL.';
    }
    return message;
  }
  if (typeof error === 'string' && error.trim()) {
    return error.trim();
  }
  return 'Something went wrong. Try again.';
}

/** True when a fallback provider should take over. */
export function shouldUseFallback(error: unknown): boolean {
  if (error instanceof FloatingApiError) {
    if (
      error.code === 'network' ||
      error.code === 'timeout' ||
      error.code === 'rate_limit' ||
      error.code === 'server'
    ) {
      return true;
    }
    if (typeof error.status === 'number') {
      return error.status === 429 || error.status >= 500;
    }
  }
  return false;
}
