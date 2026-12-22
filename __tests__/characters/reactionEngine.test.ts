import {
  MOOD_STATES,
  MOOD_TAGS,
  actionReaction,
  isMoodTag,
  moodEventForTag,
  parseMoodReply,
  pokeReaction,
  reduceCharacterState,
  stripMoodTags,
} from '../../src/characters';

describe('mood tags', () => {
  test('maps every tag to a state', () => {
    expect(MOOD_TAGS).toEqual([
      'happy',
      'thinking',
      'teasing',
      'surprised',
      'sleepy',
    ]);
    expect(MOOD_STATES.teasing).toBe('playful');
    expect(MOOD_STATES.surprised).toBe('surprised');
    expect(MOOD_STATES.sleepy).toBe('sleeping');
    expect(isMoodTag('HAPPY')).toBe(true);
    expect(isMoodTag('angry')).toBe(false);
  });

  test('reads the first tag and removes every tag from the text', () => {
    const parsed = parseMoodReply('[teasing] Oh, you noticed. [surprised] Yes.');
    expect(parsed.tag).toBe('teasing');
    expect(parsed.state).toBe('playful');
    expect(parsed.text).toBe('Oh, you noticed. Yes.');
    expect(parsed.text).not.toContain('[');
    const plain = parseMoodReply('No tag here.');
    expect(plain.state).toBeNull();
    expect(plain.text).toBe('No tag here.');
    expect(stripMoodTags('[sleepy]\n\nZzz…')).toBe('Zzz…');
  });

  test('a tag reaches the state machine as an event', () => {
    expect(reduceCharacterState('thinking', moodEventForTag('surprised'))).toBe(
      'surprised',
    );
    expect(reduceCharacterState('idle', moodEventForTag('happy'))).toBe('happy');
  });

  test('a poke wakes a sleepy character and teases an awake one', () => {
    expect(pokeReaction('sleeping').state).toBe('idle');
    expect(pokeReaction('idle').state).toBe('playful');
    expect(pokeReaction('error').state).toBe('idle');
    expect(actionReaction(true)).toBe('happy');
    expect(actionReaction(false)).toBe('error');
  });
});
