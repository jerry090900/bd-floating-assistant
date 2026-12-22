/**
 * Procedural animation layer plus the pluggable animator interface.
 *
 * The built-in animator is lightweight math only: no images, no assets.
 * A future Rive or Live2D renderer only has to implement
 * `ICharacterAnimator` and register itself; core code does not change.
 */

import type { CharacterState } from './types';

export interface AnimatorContext {
  state: CharacterState;
  /** Time since the state started, in ms. */
  stateSinceMs: number;
  /** Total animation clock, in ms. */
  elapsedMs: number;
  outfitId: string;
  expressionId: string;
  reducedMotion: boolean;
}

export interface CharacterFrame {
  expressionId: string;
  outfitId: string;
  /** Uniform scale around the character anchor. */
  scale: number;
  /** Vertical offset in dp. */
  translateY: number;
  /** Slight body sway in degrees. */
  rotateDeg: number;
  opacity: number;
  /** 0 – 1 rim light while speaking. */
  glow: number;
  /** Clip id for asset based animators. */
  clipId: string | null;
}

export interface ICharacterAnimator {
  readonly id: string;
  readonly label?: string;
  /** `distance` is a drawable image or a Rive artboard. */
  frame(context: AnimatorContext): CharacterFrame;
}

const TAU = Math.PI * 2;

function neutralFrame(
  expressionId: string,
  outfitId: string,
  clipId: string | null = null,
): CharacterFrame {
  return {
    expressionId,
    outfitId,
    scale: 1,
    translateY: 0,
    rotateDeg: 0,
    opacity: 1,
    glow: 0,
    clipId,
  };
}

/**
 * Idle breathing, gentle sway, a sleepy droop, a surprised hop and a
 * speaking pulse.
 * All values are small, so the character never looks shaky.
 */
export const proceduralAnimator: ICharacterAnimator = {
  id: 'procedural',
  label: 'Light breathing and sway',
  frame(context: AnimatorContext): CharacterFrame {
    if (context.reducedMotion) {
      return neutralFrame(context.expressionId, context.outfitId);
    }
    const t = Number.isFinite(context.elapsedMs)
      ? Math.max(0, context.elapsedMs)
      : 0;
    const breathing = Math.sin((TAU * t) / 3200);
    const sway = Math.sin((TAU * t) / 5200);
    let scale = 1 + breathing * 0.012;
    let translateY = breathing * 1.5;
    let rotateDeg = sway * 1.4;
    let glow = 0;

    switch (context.state) {
      case 'speaking': {
        const pulse = 0.5 + 0.5 * Math.sin((TAU * t) / 260);
        scale += 0.02 * pulse;
        glow = 0.35 + 0.25 * pulse;
        break;
      }
      case 'thinking':
        rotateDeg = sway * 2.2;
        translateY = breathing * 1.2 - 1;
        break;
      case 'happy': {
        scale += Math.abs(Math.sin((TAU * t) / 900)) * 0.015;
        break;
      }
      case 'surprised': {
        const jump = Math.abs(Math.sin((TAU * t) / 520));
        translateY = -jump * 3;
        scale += jump * 0.03;
        glow = 0.2 + 0.2 * jump;
        break;
      }
      case 'playful': {
        const bounce = Math.abs(Math.sin((TAU * t) / 700));
        translateY = -bounce * 4;
        scale += bounce * 0.018;
        rotateDeg = sway * 3;
        break;
      }
      case 'bored':
        translateY = 2 + breathing * 0.8;
        rotateDeg = sway * 0.6;
        break;
      case 'sleeping':
        scale = 1 + Math.sin((TAU * t) / 5200) * 0.006;
        translateY = 3 + Math.sin((TAU * t) / 5200) * 0.6;
        rotateDeg = 2.5;
        break;
      case 'error':
        rotateDeg = sway * 1.8;
        break;
      default:
        break;
    }

    const round = (value: number): number => Math.round(value * 1000) / 1000;
    return {
      expressionId: context.expressionId,
      outfitId: context.outfitId,
      scale: round(scale),
      translateY: round(translateY),
      rotateDeg: round(rotateDeg),
      opacity: 1,
      glow: round(glow),
      clipId: null,
    };
  },
};

/** Animator registry: the extension point for Rive, Live2D or GIF renderers. */
export class AnimatorRegistry {
  private readonly animators = new Map<string, ICharacterAnimator>();
  private active: string;

  constructor(initial: ICharacterAnimator = proceduralAnimator) {
    this.animators.set(initial.id, initial);
    this.active = initial.id;
  }

  register(
    animator: ICharacterAnimator,
    options?: { replace?: boolean },
  ): boolean {
    const id = animator.id.trim();
    if (!id) {
      return false;
    }
    if (this.animators.has(id) && !options?.replace) {
      return false;
    }
    this.animators.set(id, { ...animator, id });
    return true;
  }

  unregister(id: string): boolean {
    if (id === this.active) {
      this.active = proceduralAnimator.id;
    }
    return this.animators.delete(id);
  }

  select(id: string): boolean {
    if (!this.animators.has(id)) {
      return false;
    }
    this.active = id;
    return true;
  }

  activeId(): string {
    return this.active;
  }

  get(id?: string): ICharacterAnimator | null {
    return this.animators.get(id ?? this.active) ?? null;
  }

  list(): ICharacterAnimator[] {
    return Array.from(this.animators.values());
  }

  /** Frame for the active animator, with a safe fallback. */
  frame(context: AnimatorContext): CharacterFrame {
    const animator = this.get();
    if (!animator) {
      return neutralFrame(context.expressionId, context.outfitId);
    }
    try {
      return animator.frame(context);
    } catch {
      return neutralFrame(context.expressionId, context.outfitId);
    }
  }
}
