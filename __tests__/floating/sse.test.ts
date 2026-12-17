import {
  createSseParser,
  extractDeltaContent,
  extractPayloadError,
  parseSseData,
} from '../../src/floating/sse';

describe('SSE parsing', () => {
  test('parses chunks split across data lines and CRLF boundaries', () => {
    const events: string[] = [];
    const parser = createSseParser(data => events.push(data));

    parser.push('data: {"choices":[{"delta":{"con');
    parser.push('tent":"Hel"}}]}\r\n\r\n');
    parser.push('data: {"choices":[{"delta":{"content":"lo"}}]}\n\n');
    parser.push('data: [DONE]\n\n');
    parser.flush();

    expect(events).toHaveLength(3);
    expect(parseSseData(events[0]).content).toBe('Hel');
    expect(parseSseData(events[1]).content).toBe('lo');
    expect(parseSseData(events[2]).done).toBe(true);
  });

  test('flush dispatches a final event without a trailing blank line', () => {
    const events: string[] = [];
    const parser = createSseParser(data => events.push(data));
    parser.push('data: {"choices":[{"delta":{"content":"tail"}}]}');
    expect(events).toHaveLength(0);
    parser.flush();
    expect(events).toHaveLength(1);
    expect(parseSseData(events[0]).content).toBe('tail');
  });

  test('ignores comments and other SSE fields', () => {
    const events: string[] = [];
    const parser = createSseParser(data => events.push(data));
    parser.push(': keep-alive\n');
    parser.push('event: message\n');
    parser.push('data: {"choices":[{"message":{"content":"full"}}]}\n\n');
    parser.flush();
    expect(events).toHaveLength(1);
    expect(extractDeltaContent(JSON.parse(events[0]))).toBe('full');
  });

  test('extracts stream error messages', () => {
    expect(extractPayloadError({ error: { message: 'bad key' } })).toBe(
      'bad key',
    );
    expect(extractPayloadError({ error: 'plain error' })).toBe('plain error');
    expect(extractPayloadError({})).toBeNull();
  });

  test('handles provider error objects and malformed data safely', () => {
    const parsed = parseSseData('{"error":{"message":"rate limited"}}');
    expect(parsed.error).toBe('rate limited');
    expect(parseSseData('not json')).toEqual({ done: false, content: '' });
    expect(parseSseData('')).toEqual({ done: false, content: '' });
  });

  test('reads content from delta, message and legacy text choices', () => {
    expect(
      extractDeltaContent({ choices: [{ delta: { content: 'd' } }] }),
    ).toBe('d');
    expect(
      extractDeltaContent({ choices: [{ message: { content: 'm' } }] }),
    ).toBe('m');
    expect(extractDeltaContent({ choices: [{ text: 't' }] })).toBe('t');
    expect(extractDeltaContent({ choices: [] })).toBe('');
    expect(extractDeltaContent(null)).toBe('');
  });
});
