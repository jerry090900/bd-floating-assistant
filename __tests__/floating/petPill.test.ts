import {
  PET_PILL_GAP_DP,
  petPillPosition,
  petPillPreview,
  petPillSide,
  petPillText,
  shouldSpeakMinimizedReply,
} from '../../src/floating/petPill';

describe('pet status pill', () => {
  test('shows the busy states', () => {
    expect(petPillText('thinking', 'old reply')).toBe('Thinking…');
    expect(petPillText('searching', 'old reply')).toBe('Searching web…');
    expect(petPillText('speaking', 'old reply')).toBe('Speaking…');
  });

  test('idle shows a short clean preview of the newest reply', () => {
    const preview = petPillText('idle', '**Done** — see this.\n\nMore text.');
    expect(preview).toContain('Done');
    expect(preview).not.toContain('**');
    expect(petPillText('idle', '')).toBe('');
    expect(petPillPreview('word '.repeat(100)).length).toBeLessThanOrEqual(120);
  });

  test('sits on the inward side and stays inside the screen', () => {
    expect(petPillSide(40, 1080)).toBe('right');
    expect(petPillSide(1000, 1080)).toBe('left');
    const left = petPillPosition({
      screenWidth: 1080,
      screenHeight: 2400,
      topInset: 80,
      bottomInset: 60,
      bubbleX: 0,
      bubbleY: 800,
      bubbleSize: 160,
      pillWidth: 400,
      pillHeight: 100,
    });
    expect(left.side).toBe('right');
    expect(left.x).toBe(160 + PET_PILL_GAP_DP);
    expect(left.y).toBe(800 + 30);
    const right = petPillPosition({
      screenWidth: 1080,
      screenHeight: 2400,
      topInset: 80,
      bottomInset: 60,
      bubbleX: 1080 - 160,
      bubbleY: 900,
      bubbleSize: 160,
      pillWidth: 200,
      pillHeight: 100,
    });
    expect(right.side).toBe('left');
    expect(right.x).toBe(1080 - 160 - 200 - PET_PILL_GAP_DP);
  });

  test('windowless voice and minimized replies speak only while minimized', () => {
    expect(shouldSpeakMinimizedReply({ cardOpen: false, reply: 'Hello' })).toBe(true);
    expect(
      shouldSpeakMinimizedReply({ cardOpen: false, reply: 'Hi', fromVoice: true }),
    ).toBe(true);
    expect(shouldSpeakMinimizedReply({ cardOpen: true, reply: 'Hello' })).toBe(false);
    expect(shouldSpeakMinimizedReply({ cardOpen: false, reply: '   ' })).toBe(false);
  });
});
