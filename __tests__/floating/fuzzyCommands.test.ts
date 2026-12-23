import { parseDailyIntent } from '../../src/floating/dailyActions';
import { parsePhoneCommand } from '../../src/floating/phoneActions';
import {
  allowedDistance,
  canonicalizeKeywords,
  fuzzyEquals,
  fuzzyKeyword,
  levenshtein,
} from '../../src/floating/fuzzy';

describe('spell tolerant commands', () => {
  test('measures edit distance', () => {
    expect(levenshtein('open', 'open')).toBe(0);
    expect(levenshtein('opn', 'open')).toBe(1);
    expect(levenshtein('yotube', 'youtube')).toBe(1);
    expect(levenshtein('tmer', 'timer')).toBe(1);
    expect(allowedDistance('opn')).toBe(1);
    expect(allowedDistance('yotube')).toBe(1);
    expect(allowedDistance('remider')).toBe(2);
  });

  test('matches a word with a small typo', () => {
    expect(fuzzyEquals('yotube', 'youtube')).toBe(true);
    expect(fuzzyEquals('tmer', 'timer')).toBe(true);
    expect(fuzzyEquals('banana', 'timer')).toBe(false);
    expect(fuzzyEquals('Chrome', 'home')).toBe(false);
    expect(fuzzyEquals('send', 'set')).toBe(false);
    expect(fuzzyKeyword('remider', ['remind', 'reminder'])).toBe('reminder');
    expect(fuzzyKeyword('alrm', ['alarm'])).toBe('alarm');
    expect(fuzzyKeyword('serch', ['search'])).toBe('search');
    expect(fuzzyKeyword('timer', ['search', 'timer'])).toBe('timer');
    expect(fuzzyKeyword('timr', ['search', 'timer'])).toBe('timer');
    expect(fuzzyKeyword('pineapple', ['timer', 'alarm'])).toBeNull();
  });

  test('canonicalizes only the command words', () => {
    expect(
      canonicalizeKeywords('opn yotube', ['open', 'youtube']),
    ).toBe('open youtube');
    expect(
      canonicalizeKeywords('set a 5 minute tmer', ['set', 'timer']),
    ).toBe('set a 5 minute timer');
  });
});

describe('typo daily intents resolve locally', () => {
  test('a misspelled timer still sets a timer', () => {
    const intent = parseDailyIntent('set a 5 minute tmer');
    expect(intent?.kind).toBe('timer');
    expect(intent?.args.seconds).toBe(300);
  });

  test('a misspelled alarm still sets an alarm', () => {
    const intent = parseDailyIntent('set an alrm for 7:30 am');
    expect(intent?.kind).toBe('alarm');
    expect(intent?.args.hour).toBe(7);
  });

  test('a misspelled reminder opens the calendar', () => {
    const intent = parseDailyIntent('remider me to call mom');
    expect(intent?.kind).toBe('reminder');
    expect(intent?.args.title).toBe('call mom');
  });

  test('a misspelled YouTube search still searches', () => {
    const intent = parseDailyIntent('serch yotube for lo-fi beats');
    expect(intent?.kind).toBe('youtube_search');
    expect(intent?.args.query).toBe('lo-fi beats');
  });

  test('a countdown reminder is a timer labelled Reminder', () => {
    const intent = parseDailyIntent('set a reminder for 2 minutes');
    expect(intent?.kind).toBe('timer');
    expect(intent?.args.seconds).toBe(120);
    expect(intent?.args.message).toBe('Reminder');
    expect(intent?.reply).toBe('Reminder set for 2 minutes.');
  });

  test('a misspelled open command still opens the app', () => {
    expect(parsePhoneCommand('opn yotube')).toEqual({
      kind: 'open_app_name',
      args: { name: 'yotube' },
    });
  });

  test('real questions still go to the model', () => {
    expect(parseDailyIntent('what is a timer')).toBeNull();
    expect(parseDailyIntent('explain how alarms work in Android')).toBeNull();
    expect(parsePhoneCommand('what does open mean')).toBeNull();
  });
});
