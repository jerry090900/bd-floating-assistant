import { parseDailyIntent } from '../../src/floating/dailyActions';
import { parsePhoneCommand } from '../../src/floating/phoneActions';

describe('local daily commands', () => {
  test('sets a timer with seconds', () => {
    const intent = parseDailyIntent('Set a 5 minute timer');
    expect(intent?.kind).toBe('timer');
    expect(intent?.args.seconds).toBe(300);
    expect(intent?.reply).toBe('Timer set for 5 minutes.');

    expect(parseDailyIntent('start a 30 second timer')?.args.seconds).toBe(30);
    expect(parseDailyIntent('set timer for 2 hours')?.args.seconds).toBe(7200);
  });

  test('sets an alarm at a clock time', () => {
    const intent = parseDailyIntent('Set alarm for 7:30 am');
    expect(intent?.kind).toBe('alarm');
    expect(intent?.args.hour).toBe(7);
    expect(intent?.args.minute).toBe(30);
    expect(intent?.reply).toBe('Alarm set for 07:30.');

    expect(parseDailyIntent('wake me up at 6 pm')?.args.hour).toBe(18);
  });

  test('opens a calendar reminder', () => {
    const intent = parseDailyIntent('Remind me to call the plumber');
    expect(intent?.kind).toBe('reminder');
    expect(intent?.args.title).toBe('call the plumber');
  });

  test('opens YouTube and Maps', () => {
    expect(parseDailyIntent('Search YouTube for lo-fi beats')?.args.query).toBe(
      'lo-fi beats',
    );
    expect(parseDailyIntent('directions to the airport')?.args.place).toBe(
      'the airport',
    );
    expect(parseDailyIntent('navigate to MG Road')?.kind).toBe(
      'maps_directions',
    );
  });

  test('opens a draft and never sends it', () => {
    const email = parseDailyIntent('email mom@example.com about dinner');
    expect(email?.kind).toBe('compose_email');
    expect(email?.args.to).toBe('mom@example.com');
    expect(email?.args.subject).toBe('dinner');

    expect(parseDailyIntent('send a message to 9876543210')?.kind).toBe(
      'compose_message',
    );
  });

  test('leaves normal chat to the model', () => {
    expect(parseDailyIntent('what is a timer')).toBeNull();
    expect(parseDailyIntent('tell me about alarms')).toBeNull();
    expect(parseDailyIntent('directions of the wind')).toBeNull();
  });
});

describe('third-party app launch normalization', () => {
  test('strips a trailing app or application word', () => {
    expect(parsePhoneCommand('Open youtube app')).toEqual({
      kind: 'open_app_name',
      args: { name: 'youtube' },
    });
    expect(parsePhoneCommand('launch Chrome application')).toEqual({
      kind: 'open_app_name',
      args: { name: 'Chrome' },
    });
    expect(parsePhoneCommand('open Echo Music')).toEqual({
      kind: 'open_app_name',
      args: { name: 'Echo Music' },
    });
  });

  test('keeps an explicit package name', () => {
    expect(parsePhoneCommand('open com.google.android.youtube')).toEqual({
      kind: 'open_app',
      args: { packageName: 'com.google.android.youtube' },
    });
  });
});
