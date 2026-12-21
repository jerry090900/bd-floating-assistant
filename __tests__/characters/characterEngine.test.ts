import {
  AnimatorRegistry,
  BehaviorHookRegistry,
  REM_MANIFEST,
  REM_PACK,
  buildCharacterManifest,
  buildCharacterManifestJson,
  createHookRegistry,
  packFilePlan,
  proceduralAnimator,
  remGreeting,
  remLine,
  remSystemPrompt,
  validateCharacterManifest,
  type AnimatorContext,
  type ICharacterAnimator,
} from '../../src/characters';

const BASE_CONTEXT: AnimatorContext = {
  state: 'idle',
  stateSinceMs: 0,
  elapsedMs: 0,
  outfitId: 'maid-classic',
  expressionId: 'rem-idle',
  reducedMotion: false,
};

describe('Rem character pack', () => {
  test('has all 8 states, an outfit and a polite prompt', () => {
    expect(REM_PACK.manifest.name).toBe('Rem');
    expect(REM_MANIFEST.animations).toHaveLength(8);
    expect(REM_MANIFEST.expressions).toHaveLength(8);
    expect(REM_MANIFEST.outfits[0].default).toBe(true);
    expect(REM_MANIFEST.systemPrompt).toContain('polite');
    expect(validateCharacterManifest(REM_MANIFEST).ok).toBe(true);
  });

  test('speaks warmly and remembers a name', () => {
    expect(remGreeting()).toBe('Good to see you!');
    expect(remGreeting('Alex')).toBe('Good to see you, Alex!');
    const prompt = remSystemPrompt({
      name: 'Alex',
      preferences: ['tea', '  '],
    });
    expect(prompt).toContain('You are Rem');
    expect(prompt).toContain("The user's name is Alex.");
    expect(prompt).toContain('The user likes: tea.');
    expect(prompt).not.toContain(';;');
  });

  test('has one short line per state', () => {
    expect(remLine('speaking')).toContain('Here is what I found');
    expect(remLine('sleeping')).toBe('Zzz…');
    expect(remLine('bored', 99)).toContain('notes');
  });
});

describe('procedural animator', () => {
  test('is deterministic and does nothing with reduced motion', () => {
    expect(proceduralAnimator.frame(BASE_CONTEXT)).toEqual(
      proceduralAnimator.frame(BASE_CONTEXT),
    );
    const still = proceduralAnimator.frame({
      ...BASE_CONTEXT,
      elapsedMs: 900,
      reducedMotion: true,
    });
    expect(still.scale).toBe(1);
    expect(still.translateY).toBe(0);
    expect(still.rotateDeg).toBe(0);
    expect(still.glow).toBe(0);
  });

  test('breathes while idle and pulses while speaking', () => {
    const idle = proceduralAnimator.frame({ ...BASE_CONTEXT, elapsedMs: 130 });
    expect(idle.scale).not.toBe(1);
    const speaking = proceduralAnimator.frame({
      ...BASE_CONTEXT,
      state: 'speaking',
      elapsedMs: 130,
    });
    expect(speaking.scale).toBeGreaterThan(idle.scale);
    expect(speaking.glow).toBeGreaterThan(0.3);
  });

  test('playful bounces and sleeping droops', () => {
    const playful = proceduralAnimator.frame({
      ...BASE_CONTEXT,
      state: 'playful',
      elapsedMs: 175,
    });
    expect(playful.translateY).toBeLessThan(0);
    const sleeping = proceduralAnimator.frame({
      ...BASE_CONTEXT,
      state: 'sleeping',
      elapsedMs: 2600,
    });
    expect(sleeping.translateY).toBeGreaterThan(0);
  });

  test('a new renderer plugs in without core changes', () => {
    const registry = new AnimatorRegistry();
    const rive: ICharacterAnimator = {
      id: 'rive-stub',
      label: 'Rive renderer',
      frame: context => ({
        expressionId: context.expressionId,
        outfitId: context.outfitId,
        scale: 2,
        translateY: 0,
        rotateDeg: 0,
        opacity: 1,
        glow: 0,
        clipId: 'clip-idle',
      }),
    };
    expect(registry.register(rive)).toBe(true);
    expect(registry.register(rive)).toBe(false);
    expect(registry.register(rive, { replace: true })).toBe(true);
    expect(registry.select('rive-stub')).toBe(true);
    expect(registry.select('missing')).toBe(false);
    expect(registry.frame(BASE_CONTEXT).scale).toBe(2);
    expect(registry.unregister('rive-stub')).toBe(true);
    expect(registry.activeId()).toBe('procedural');
    expect(registry.frame(BASE_CONTEXT).scale).toBe(1);
  });
});

describe('behaviour hooks', () => {
  test('greets the user on a new ask', () => {
    const hooks = createHookRegistry();
    const result = hooks.run({
      type: 'ask',
      state: 'thinking',
      previousState: 'idle',
      now: 1,
      userName: 'Alex',
    });
    expect(result?.line).toBe('Yes, Alex?');
  });

  test('says a line when bored or asleep', () => {
    const hooks = createHookRegistry();
    expect(
      hooks.run({
        type: 'idle-tick',
        state: 'bored',
        previousState: 'idle',
        now: 2,
      })?.line,
    ).toContain('quiet');
    expect(
      hooks.run({
        type: 'idle-tick',
        state: 'sleeping',
        previousState: 'bored',
        now: 3,
      })?.line,
    ).toBe('Zzz…');
  });

  test('a broken hook does not stop the others', () => {
    const hooks = new BehaviorHookRegistry();
    hooks.register({
      id: 'broken',
      onEvent() {
        throw new Error('boom');
      },
    });
    hooks.register({
      id: 'line',
      onEvent: () => ({ line: 'still here' }),
    });
    expect(
      hooks.run({
        type: 'speak-done',
        state: 'happy',
        previousState: 'speaking',
        now: 4,
      })?.line,
    ).toBe('still here');
    expect(hooks.has('broken')).toBe(true);
    expect(hooks.unregister('broken')).toBe(true);
    expect(hooks.list()).toHaveLength(1);
  });
});

describe('AI character creator', () => {
  test('builds a valid manifest from a short draft', () => {
    const manifest = buildCharacterManifest(
      {
        name: 'Mika',
        vibe: 'calm and curious',
        speakingStyle: 'short polite English',
        accentColor: '#7fc8f8',
      },
      42,
    );
    expect(manifest.id).toBe('custom-mika');
    expect(manifest.name).toBe('Mika');
    expect(manifest.accentColor).toBe('#7FC8F8');
    expect(manifest.createdAt).toBe(42);
    expect(manifest.animations).toHaveLength(8);
    expect(manifest.outfits).toHaveLength(1);
    expect(manifest.systemPrompt).toContain('Mika');
    expect(validateCharacterManifest(manifest).ok).toBe(true);
  });

  test('writes manifest JSON and lists the pack files', () => {
    const json = buildCharacterManifestJson({ name: 'Yui' }, 7);
    expect(JSON.parse(json).name).toBe('Yui');
    const plan = packFilePlan(buildCharacterManifest({ name: 'Yui' }, 7));
    expect(plan[0]).toEqual({ path: 'manifest.json', role: 'manifest' });
    expect(plan.filter(item => item.role === 'animation')).toHaveLength(8);
    expect(plan.filter(item => item.role === 'expression')).toHaveLength(8);
  });

  test('refuses a nameless character', () => {
    expect(() => buildCharacterManifest({ name: '  ' })).toThrow();
  });
});
