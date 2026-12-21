import {
  actionArgsJson,
  actionStepLabel,
  confirmationMessage,
  isSensitiveApp,
  needsConfirmation,
  parsePhoneCommand,
} from '../../src/floating/phoneActions';

describe('phone commands', () => {
  test('opens an app by its name', () => {
    expect(parsePhoneCommand('Open YouTube')).toEqual({
      kind: 'open_app_name',
      args: { name: 'YouTube' },
    });
    expect(parsePhoneCommand('launch chrome')).toEqual({
      kind: 'open_app_name',
      args: { name: 'chrome' },
    });
  });

  test('handles "open YouTube app" and "launch Chrome app"', () => {
    expect(parsePhoneCommand('open YouTube app')).toEqual({
      kind: 'open_app_name',
      args: { name: 'YouTube' },
    });
    expect(parsePhoneCommand('launch Chrome application')).toEqual({
      kind: 'open_app_name',
      args: { name: 'Chrome' },
    });
    expect(parsePhoneCommand('please open Settings')).toEqual({
      kind: 'open_app_name',
      args: { name: 'Settings' },
    });
  });

  test('keeps a package name explicit', () => {
    expect(parsePhoneCommand('open com.android.chrome')).toEqual({
      kind: 'open_app',
      args: { packageName: 'com.android.chrome' },
    });
  });

  test('reads tap, type, scroll and navigation commands', () => {
    expect(parsePhoneCommand('tap Send')).toEqual({
      kind: 'tap_text',
      args: { text: 'Send' },
    });
    expect(parsePhoneCommand('tap at 500 900')).toEqual({
      kind: 'tap',
      args: { x: 500, y: 900 },
    });
    expect(parsePhoneCommand('type hello there')).toEqual({
      kind: 'type_text',
      args: { text: 'hello there' },
    });
    expect(parsePhoneCommand('scroll down')).toEqual({
      kind: 'scroll',
      args: { direction: 'down' },
    });
    expect(parsePhoneCommand('go back')).toEqual({ kind: 'back', args: {} });
    expect(parsePhoneCommand('home')).toEqual({ kind: 'home', args: {} });
  });

  test('leaves normal chat messages alone', () => {
    expect(parsePhoneCommand('How do I open a bank account?')).toBeNull();
    expect(parsePhoneCommand('what is Chrome?')).toBeNull();
    expect(parsePhoneCommand('')).toBeNull();
  });

  test('step labels match the examples', () => {
    expect(
      actionStepLabel({ kind: 'open_app_name', args: { name: 'Chrome' } }),
    ).toBe('Opening Chrome…');
    expect(actionStepLabel({ kind: 'tap_text', args: { text: 'Send' } })).toBe(
      'Tapping "Send"…',
    );
    expect(actionStepLabel({ kind: 'type_text', args: { text: 'hi' } })).toBe(
      'Typing…',
    );
    expect(actionArgsJson({ kind: 'tap', args: { x: 4, y: 5 } })).toBe(
      '{"x":4,"y":5}',
    );
  });
});

describe('safe action confirmation', () => {
  test('opening a normal app needs no confirmation', () => {
    expect(
      needsConfirmation({ kind: 'open_app_name', args: { name: 'YouTube' } }),
    ).toBe(false);
  });

  test('opening a money or security app needs one tap', () => {
    expect(
      needsConfirmation({ kind: 'open_app_name', args: { name: 'Paytm' } }),
    ).toBe(true);
    expect(
      needsConfirmation({ kind: 'open_app_name', args: { name: 'Settings' } }),
    ).toBe(true);
    expect(
      needsConfirmation({
        kind: 'open_app',
        args: { packageName: 'com.android.settings' },
      }),
    ).toBe(true);
  });

  test('sending, deleting and paying need one tap', () => {
    expect(
      needsConfirmation({ kind: 'tap_text', args: { text: 'Send' } }),
    ).toBe(true);
    expect(
      needsConfirmation({ kind: 'tap_text', args: { text: 'Delete chat' } }),
    ).toBe(true);
    expect(
      needsConfirmation({ kind: 'tap_text', args: { text: 'Pay now' } }),
    ).toBe(true);
    expect(needsConfirmation({ kind: 'tap_text', args: { text: 'OK' } })).toBe(
      false,
    );
  });

  test('a sensitive app makes every tap confirmed', () => {
    expect(
      needsConfirmation(
        { kind: 'tap', args: { x: 10, y: 20 } },
        { packageName: 'com.whatsapp' },
      ),
    ).toBe(true);
    expect(
      needsConfirmation(
        { kind: 'type_text', args: { text: 'hi' } },
        { packageName: 'com.whatsapp' },
      ),
    ).toBe(true);
  });

  test('scrolling and going back stay free', () => {
    expect(needsConfirmation({ kind: 'scroll', args: {} })).toBe(false);
    expect(needsConfirmation({ kind: 'back', args: {} })).toBe(false);
    expect(isSensitiveApp('com.android.settings')).toBe(true);
    expect(isSensitiveApp('com.google.android.youtube')).toBe(false);
  });

  test('confirmation messages name the target', () => {
    expect(
      confirmationMessage({
        kind: 'open_app_name',
        args: { name: 'Settings' },
      }),
    ).toBe('Confirm: open Settings?');
  });
});
