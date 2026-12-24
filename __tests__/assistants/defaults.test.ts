import {
  BUILT_IN_ASSISTANTS,
  DEFAULT_ASSISTANT,
  OPTIONAL_ASSISTANT_ID,
  isBuiltInAssistant,
  optionalBuiltInAssistants,
} from '../../src/assistants/defaults';
import {DEFAULT_OVERLAY_STYLE, parseOverlayStyle} from '../../src/floating/overlayStyle';

describe('default assistant is Rem', () => {
  test('Rem is the fresh-install default and BD Mini is optional', () => {
    expect(DEFAULT_ASSISTANT.id).toBe('rem');
    expect(DEFAULT_ASSISTANT.name).toBe('Rem');
    expect(BUILT_IN_ASSISTANTS.map(entry => entry.id)).toEqual(['rem', 'bd-mini']);
    expect(BUILT_IN_ASSISTANTS[0].optional).toBe(false);
    expect(optionalBuiltInAssistants().map(entry => entry.id)).toEqual([
      OPTIONAL_ASSISTANT_ID,
    ]);
    expect(isBuiltInAssistant('rem')).toBe(true);
    expect(isBuiltInAssistant('bd-mini')).toBe(true);
    expect(isBuiltInAssistant('someone-else')).toBe(false);
  });

  test('the character overlay style is the default', () => {
    expect(DEFAULT_OVERLAY_STYLE.mode).toBe('character');
    expect(parseOverlayStyle(null).mode).toBe('character');
    expect(parseOverlayStyle('{"mode":"bubble"}').mode).toBe('bubble');
  });
});
