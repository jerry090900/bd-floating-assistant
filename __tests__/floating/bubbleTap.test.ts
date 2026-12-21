import {
  bubbleTapAction,
  shouldOpenCardOnTap,
} from '../../src/floating/bubbleTap';

describe('one tap on the bubble', () => {
  test('stops speech while Rem is speaking', () => {
    expect(bubbleTapAction({ speaking: true })).toBe('stop-speech');
    expect(bubbleTapAction({ speaking: true, quickMenuShown: false })).toBe(
      'stop-speech',
    );
  });

  test('toggles the card while Rem is silent', () => {
    expect(bubbleTapAction({ speaking: false })).toBe('toggle-card');
    expect(bubbleTapAction({})).toBe('toggle-card');
  });

  test('closes the quick menu first', () => {
    expect(bubbleTapAction({ quickMenuShown: true, speaking: true })).toBe(
      'close-menu',
    );
  });

  test('a stop tap never opens the expanded card', () => {
    expect(shouldOpenCardOnTap(true, false)).toBe(false);
    expect(shouldOpenCardOnTap(true, true)).toBe(false);
    expect(shouldOpenCardOnTap(false, false)).toBe(true);
    expect(shouldOpenCardOnTap(false, true)).toBe(false);
  });
});
