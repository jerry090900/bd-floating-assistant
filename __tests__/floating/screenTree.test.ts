import {
  compressScreenTree,
  formatScreenContext,
  SCREEN_PROTECTED_TEXT,
  SCREEN_MAX_ELEMENTS,
} from '../../src/floating/screenTree';

describe('screen tree compression', () => {
  test('writes compact numbered lines with the app header', () => {
    const result = compressScreenTree({
      packageName: 'com.example.app',
      displayWidth: 1080,
      displayHeight: 2400,
      nodes: [
        {
          className: 'android.widget.Button',
          text: 'Send',
          clickable: true,
          bounds: { left: 860, top: 2050, right: 980, bottom: 2150 },
        },
      ],
    });
    const lines = result.text.split('\n');
    expect(lines[0]).toContain('app: com.example.app');
    expect(lines[1]).toContain('[1] Button "Send" clickable');
    expect(lines[1]).toContain('(920,2100)');
    expect(result.elements[0]).toMatchObject({
      label: 'Send',
      clickable: true,
      centerX: 920,
      centerY: 2100,
    });
  });

  test('skips password fields and their text', () => {
    const result = compressScreenTree({
      nodes: [
        {
          className: 'android.widget.EditText',
          text: 'hunter2',
          editable: true,
          password: true,
          bounds: { left: 100, top: 400, right: 900, bottom: 500 },
        },
        {
          className: 'android.widget.Button',
          text: 'Sign in',
          clickable: true,
          bounds: { left: 100, top: 600, right: 900, bottom: 700 },
        },
      ],
    });
    expect(result.text).not.toContain('hunter2');
    expect(result.text).not.toContain('password');
    expect(result.text).toContain('Sign in');
  });

  test('marks protected or empty screens', () => {
    expect(compressScreenTree({ nodes: [] }).blocked).toBe(true);
    expect(compressScreenTree({ nodes: [], blocked: true }).text).toBe(
      SCREEN_PROTECTED_TEXT,
    );
  });

  test('caps the output characters and element count', () => {
    const nodes = Array.from({ length: SCREEN_MAX_ELEMENTS + 20 }, (_, i) => ({
      className: 'android.widget.Button',
      text: `Button ${i}`,
      clickable: true,
      bounds: { left: 10, top: 10 + i, right: 200, bottom: 40 + i },
    }));
    const capped = compressScreenTree({ nodes });
    expect(capped.elements.length).toBeLessThanOrEqual(SCREEN_MAX_ELEMENTS);
    expect(capped.truncated).toBe(true);

    const short = compressScreenTree({ nodes }, { maxChars: 120 });
    expect(short.text.length).toBeLessThanOrEqual(120);
  });

  test('builds the screen context block', () => {
    expect(formatScreenContext('   ')).toBe('');
    expect(formatScreenContext('app: x')).toContain('password fields are omitted');
  });
});
