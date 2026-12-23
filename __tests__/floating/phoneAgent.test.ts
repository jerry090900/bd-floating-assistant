import {
  MAX_AGENT_STEPS,
  agentPlanJson,
  agentPlanReply,
  buildPhonePlan,
  isSensitiveStep,
  nextAgentDecision,
  type PhonePlan,
} from '../../src/floating/phoneAgent';

const kinds = (plan: PhonePlan | null): string[] =>
  (plan?.steps ?? []).map(step => step.kind);

describe('multi-step phone plans', () => {
  test('opens an app, looks and starts the first video', () => {
    const plan = buildPhonePlan('Open youtube app and start a video');
    expect(kinds(plan)).toEqual(['open_app_name', 'read_screen', 'tap_video']);
    expect(plan?.steps[0].args).toEqual({ name: 'youtube' });
  });

  test('opens YouTube and searches for the words after "for"', () => {
    const plan = buildPhonePlan('Open YouTube and search for lo-fi beats');
    expect(kinds(plan)).toEqual([
      'open_app_name',
      'read_screen',
      'tap_text',
      'type_text',
      'tap_text',
    ]);
    expect(plan?.steps[3].args).toEqual({ text: 'lo-fi beats' });
  });

  test('handles Chrome search and a plain search command', () => {
    const plan = buildPhonePlan('Open Chrome and search for weather today');
    expect(kinds(plan)).toEqual([
      'open_app_name',
      'read_screen',
      'tap_text',
      'type_text',
      'tap_text',
    ]);
    expect(plan?.steps[1].args).toEqual({});
    expect(plan?.steps[2].label).toBe('Tapping Search…');
  });

  test('keeps a plan at six steps or fewer', () => {
    const plan = buildPhonePlan(
      'Open Chrome and tap Search and type hello and tap Search and scroll down and tap Send and tap Send',
    );
    expect(plan).not.toBeNull();
    expect((plan?.steps.length ?? 0) <= MAX_AGENT_STEPS).toBe(true);
  });

  test('leaves a normal question to the model', () => {
    expect(buildPhonePlan('How do I open a bank account?')).toBeNull();
    expect(buildPhonePlan('Open YouTube and then what is a video codec?')).toBeNull();
    expect(buildPhonePlan('')).toBeNull();
  });

  test('describes the plan in the card and in the native JSON', () => {
    const plan = buildPhonePlan('Open youtube app and start a video');
    expect(agentPlanReply(plan as PhonePlan)).toBe(
      'Working on youtube. Tap Stop to cancel.',
    );
    expect(JSON.parse(agentPlanJson(plan as PhonePlan))[0]).toEqual({
      kind: 'open_app_name',
      args: { name: 'youtube' },
      label: 'Opening youtube…',
    });
  });
});

describe('look -> act -> verify decisions', () => {
  test('runs a step when its target is on screen', () => {
    const plan = buildPhonePlan('Open YouTube and search for lo-fi beats');
    const decision = nextAgentDecision(plan as PhonePlan, 2, {
      labels: ['Search', 'Home', 'Shorts'],
    });
    expect(decision.type).toBe('run');
  });

  test('skips a tap whose label is missing instead of tapping blind', () => {
    const plan = buildPhonePlan('Open YouTube and search for lo-fi beats');
    const decision = nextAgentDecision(plan as PhonePlan, 2, {
      labels: ['Home', 'Shorts'],
    });
    expect(decision.type).toBe('skip');
  });

  test('skips the video step when the screen has no video', () => {
    const plan = buildPhonePlan('Open youtube app and start a video');
    expect(
      nextAgentDecision(plan as PhonePlan, 2, { videoCount: 0 }).type,
    ).toBe('skip');
    expect(
      nextAgentDecision(plan as PhonePlan, 2, { videoCount: 3 }).type,
    ).toBe('run');
  });

  test('stops at the end of the plan and never runs an extra step', () => {
    const plan = buildPhonePlan('Open youtube app and start a video');
    expect(nextAgentDecision(plan as PhonePlan, 3, {}).type).toBe('done');
    expect(nextAgentDecision(plan as PhonePlan, 99, {}).type).toBe('done');
  });

  test('needs one tap before a sensitive step', () => {
    expect(
      isSensitiveStep({
        kind: 'tap_text',
        args: { text: 'Send' },
        label: 'Tapping "Send"…',
      }),
    ).toBe(true);
    expect(
      isSensitiveStep(
        { kind: 'type_text', args: { text: 'hello' }, label: 'Typing…' },
        { packageName: 'com.whatsapp' },
      ),
    ).toBe(true);
    expect(
      isSensitiveStep({
        kind: 'open_app_name',
        args: { name: 'YouTube' },
        label: 'Opening YouTube…',
      }),
    ).toBe(false);
    expect(
      isSensitiveStep({
        kind: 'read_screen',
        args: {},
        label: 'Looking at the screen…',
      }),
    ).toBe(false);
  });
});
