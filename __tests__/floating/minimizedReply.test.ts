import {
  minimizedPillText,
  replyPresentation,
  tapActionWhile,
} from '../../src/floating/minimizedReply';

describe('voice-only minimized replies', () => {
  test('a closed card always speaks and never shows text', () => {
    expect(
      replyPresentation({ cardShown: false, speakWhenDone: false }),
    ).toBe('speak-only');
    expect(replyPresentation({ cardShown: false, speakWhenDone: true })).toBe(
      'speak-only',
    );
    expect(replyPresentation({ cardShown: true, speakWhenDone: true })).toBe(
      'speak-only',
    );
    expect(replyPresentation({ cardShown: true, speakWhenDone: false })).toBe(
      'show-text',
    );
  });

  test('one tap stops speech and does not open the card', () => {
    expect(tapActionWhile(true)).toBe('stop-speech');
    expect(tapActionWhile(false)).toBe('toggle-card');
  });

  test('the closed pill only shows activity, never answer text', () => {
    expect(
      minimizedPillText({
        hidden: false,
        cardShown: false,
        generating: true,
        searching: false,
        speaking: false,
      }),
    ).toBe('Thinking…');
    expect(
      minimizedPillText({
        hidden: false,
        cardShown: false,
        generating: false,
        searching: false,
        speaking: true,
      }),
    ).toBe('Speaking…');
    expect(
      minimizedPillText({
        hidden: false,
        cardShown: false,
        generating: false,
        searching: false,
        speaking: false,
      }),
    ).toBe('');
    expect(
      minimizedPillText({
        hidden: false,
        cardShown: true,
        generating: true,
        searching: false,
        speaking: false,
      }),
    ).toBe('');
  });
});
