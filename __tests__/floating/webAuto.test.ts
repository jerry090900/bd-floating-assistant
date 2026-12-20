import {
  asksForLiveInfo,
  isCasualTurn,
  shouldSearchWeb,
} from '../../src/floating/webAuto';
import {
  DEFAULT_WEB_SEARCH_PREFS,
  nextWebMode,
  normalizeWebSearchPrefs,
  webModeLabel,
} from '../../src/floating/webSearchPrefs';

describe('Web: Auto', () => {
  test('skips casual greetings and short conversational turns', () => {
    for (const prompt of ['hi', 'Hello', 'thanks', 'ok', 'good morning', 'hey there', 'sure']) {
      expect(isCasualTurn(prompt)).toBe(true);
      expect(shouldSearchWeb(prompt, 'auto')).toBe(false);
    }
  });

  test('searches live-fact questions', () => {
    const prompts = [
      'What is the weather in Delhi today?',
      'latest Android 17 news',
      'Bitcoin price right now',
      'who won the match yesterday',
      'current version of React Native',
    ];
    for (const prompt of prompts) {
      expect(asksForLiveInfo(prompt)).toBe(true);
      expect(shouldSearchWeb(prompt, 'auto')).toBe(true);
    }
  });

  test('does not search ordinary chat in auto mode', () => {
    expect(shouldSearchWeb('Write a short poem about rain', 'auto')).toBe(false);
    expect(shouldSearchWeb('explain recursion', 'auto')).toBe(false);
  });

  test('On always searches and Off never searches', () => {
    expect(shouldSearchWeb('hi', 'on')).toBe(true);
    expect(shouldSearchWeb('weather in Paris today', 'off')).toBe(false);
    expect(shouldSearchWeb('   ', 'on')).toBe(false);
  });
});

describe('web search prefs', () => {
  test('Auto is the default mode', () => {
    expect(DEFAULT_WEB_SEARCH_PREFS.mode).toBe('auto');
    expect(normalizeWebSearchPrefs(undefined).mode).toBe('auto');
    expect(normalizeWebSearchPrefs({ enabled: true }).mode).toBe('on');
    expect(normalizeWebSearchPrefs({ enabled: false }).mode).toBe('auto');
    expect(normalizeWebSearchPrefs({ mode: 'off', maxPages: 9 }).maxPages).toBe(2);
  });

  test('chip cycle goes Off -> Auto -> On -> Off', () => {
    expect(nextWebMode('off')).toBe('auto');
    expect(nextWebMode('auto')).toBe('on');
    expect(nextWebMode('on')).toBe('off');
    expect(webModeLabel('auto')).toBe('Auto');
  });
});
