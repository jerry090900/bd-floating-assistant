/**
 * Multi-step phone control agent (pure plan + decision helpers).
 *
 * A compound command such as
 * "Open YouTube and search for lo-fi beats" becomes a short plan:
 * open the app, look at the screen, find the search box, type, verify.
 *
 * The overlay runs the plan in `FloatingAssistantService` with
 * `FloatingAssistantAccessibilityService` doing Look → Act → Wait → Verify.
 * Every step reads the live node tree first, so a target is never stale.
 * This file only decides what to do next, so Jest tests the whole loop.
 */

import {
  needsConfirmation,
  parsePhoneCommand,
  isSensitiveLabel,
  type PhoneAction,
} from './phoneActions';
import { fuzzyEquals } from './fuzzy';

export const MAX_AGENT_STEPS = 6;
/** Wait between two steps, in milliseconds (Kotlin mirror). */
export const AGENT_STEP_WAIT_MS = 600;

export type AgentStepKind =
  | 'open_app'
  | 'open_app_name'
  | 'read_screen'
  | 'tap_text'
  | 'type_text'
  | 'tap_video'
  | 'scroll'
  | 'back'
  | 'home';

export interface AgentStep {
  kind: AgentStepKind;
  args: Record<string, string | number>;
  /** Short pill text, for example `Opening YouTube…`. */
  label: string;
}

export interface PhonePlan {
  prompt: string;
  steps: AgentStep[];
}

/** What the agent saw on the screen just before a step. */
export interface AgentObservation {
  /** Labels, text and content descriptions of visible nodes. */
  labels?: string[];
  /** True when the screen has a text field the agent can fill. */
  editable?: boolean;
  /** Number of video-like results on screen. */
  videoCount?: number;
  packageName?: string;
}

export type AgentDecision =
  | { type: 'run'; step: AgentStep }
  | { type: 'skip'; step: AgentStep; reason: string }
  | { type: 'done' };

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function openStep(action: PhoneAction): AgentStep {
  if (action.kind === 'open_app') {
    const packageName = String(action.args.packageName ?? '');
    return {
      kind: 'open_app',
      args: { packageName },
      label: `Opening ${packageName}…`,
    };
  }
  const name = String(action.args.name ?? 'app');
  return { kind: 'open_app_name', args: { name }, label: `Opening ${name}…` };
}

/**
 * Steps for one phrase after the opening app. Returns an empty list when the
 * phrase is not a phone action, so the caller can keep it as chat text.
 */
function followUpSteps(phrase: string): AgentStep[] {
  const text = clean(
    phrase
      .replace(/^(?:and\s+)?(?:then\s+)?(?:please\s+)?/i, '')
      .replace(/[.!?]+$/, ''),
  );
  if (!text) {
    return [];
  }

  if (/(?:start|play|watch|open)\s+(?:the\s+)?(?:a\s+)?(?:first\s+)?video/i.test(text)) {
    return [
      { kind: 'tap_video', args: {}, label: 'Starting the first video…' },
    ];
  }

  const search =
    /^(?:search|find|look\s+up|serch)\s+(?:for\s+)?(.+)$/i.exec(text);
  if (search) {
    const query = clean(search[1]);
    if (!query) {
      return [];
    }
    return [
      { kind: 'tap_text', args: { text: 'Search' }, label: 'Tapping Search…' },
      { kind: 'type_text', args: { text: query }, label: 'Typing…' },
      { kind: 'tap_text', args: { text: 'Search' }, label: 'Searching…' },
    ];
  }

  const type = /^(?:type|write|enter)\s+(.+)$/i.exec(text);
  if (type) {
    const value = clean(type[1]);
    return value
      ? [{ kind: 'type_text', args: { text: value }, label: 'Typing…' }]
      : [];
  }

  const tap = /^(?:tap|click|press)\s+(?:on\s+)?(?:the\s+)?(.+)$/i.exec(text);
  if (tap) {
    const label = clean(tap[1]);
    return label
      ? [
          {
            kind: 'tap_text',
            args: { text: label },
            label: `Tapping "${label}"…`,
          },
        ]
      : [];
  }

  const scroll = /^scroll\s+(up|down)$/i.exec(text);
  if (scroll) {
    return [
      {
        kind: 'scroll',
        args: { direction: scroll[1].toLowerCase() },
        label: `Scrolling ${scroll[1].toLowerCase()}…`,
      },
    ];
  }

  const action = parsePhoneCommand(text);
  if (!action) {
    return [];
  }
  switch (action.kind) {
    case 'back':
      return [{ kind: 'back', args: {}, label: 'Going back…' }];
    case 'home':
      return [{ kind: 'home', args: {}, label: 'Going home…' }];
    case 'open_app':
    case 'open_app_name':
      return [openStep(action)];
    case 'tap_text':
      return [
        {
          kind: 'tap_text',
          args: action.args,
          label: `Tapping "${String(action.args.text ?? '')}"…`,
        },
      ];
    case 'type_text':
      return [
        {
          kind: 'type_text',
          args: action.args,
          label: 'Typing…',
        },
      ];
    case 'scroll':
      return [
        {
          kind: 'scroll',
          args: action.args,
          label: `Scrolling ${String(action.args.direction ?? 'down')}…`,
        },
      ];
    default:
      return [];
  }
}

/**
 * Read a compound phone command into a bounded plan (never more than
 * [MAX_AGENT_STEPS]). Returns null for normal chat.
 */
export function buildPhonePlan(text: string): PhonePlan | null {
  const prompt = clean(typeof text === 'string' ? text : '');
  if (!prompt || prompt.length > 200) {
    return null;
  }

  const segments = prompt
    .split(/\s+(?:and\s+then|then|and)\s+/i)
    .map(clean)
    .filter(Boolean);
  if (segments.length === 0) {
    return null;
  }

  const first = parsePhoneCommand(segments[0]);
  const steps: AgentStep[] = [];
  let openedApp = false;

  if (first && (first.kind === 'open_app' || first.kind === 'open_app_name')) {
    steps.push(openStep(first));
    openedApp = true;
  } else if (segments.length === 1) {
    // A single step command is still a valid one-step plan.
    steps.push(...followUpSteps(segments[0]));
    return steps.length > 0 ? { prompt, steps: steps.slice(0, 1) } : null;
  } else {
    // "search chrome for X" style: keep the first phrase as a step too.
    steps.push(...followUpSteps(segments[0]));
    if (steps.length === 0) {
      return null;
    }
  }

  if (openedApp) {
    steps.push({ kind: 'read_screen', args: {}, label: 'Looking at the screen…' });
  }

  for (const segment of segments.slice(1)) {
    const next = followUpSteps(segment);
    if (next.length === 0) {
      // Half a command is not a plan: leave the whole text to the model.
      return null;
    }
    steps.push(...next);
  }

  if (steps.length === 0) {
    return null;
  }
  return { prompt, steps: steps.slice(0, MAX_AGENT_STEPS) };
}

/** True when a tap or typing step needs one user confirmation first. */
export function isSensitiveStep(
  step: AgentStep,
  context: { packageName?: string } = {},
): boolean {
  if (step.kind === 'tap_text') {
    return isSensitiveLabel(String(step.args.text ?? ''));
  }
  if (step.kind === 'type_text') {
    return needsConfirmation(
      { kind: 'type_text', args: step.args },
      { packageName: context.packageName },
    );
  }
  if (step.kind === 'open_app' || step.kind === 'open_app_name') {
    return needsConfirmation(
      step.kind === 'open_app'
        ? { kind: 'open_app', args: step.args }
        : { kind: 'open_app_name', args: step.args },
      context,
    );
  }
  return false;
}

/**
 * Look → decide. Called before every step with a fresh snapshot of the live
 * node tree. Skips a step whose target is not on screen instead of tapping a
 * random place.
 */
export function nextAgentDecision(
  plan: PhonePlan,
  index: number,
  observation: AgentObservation = {},
): AgentDecision {
  if (index < 0 || index >= plan.steps.length) {
    return { type: 'done' };
  }
  const step = plan.steps[index];
  const labels = (observation.labels ?? []).filter(Boolean);

  if (step.kind === 'tap_text') {
    const wanted = String(step.args.text ?? '').trim();
    if (!wanted) {
      return { type: 'skip', step, reason: 'No label to tap.' };
    }
    if (labels.length === 0) {
      return { type: 'run', step };
    }
    const found = labels.some(
      label =>
        fuzzyEquals(label, wanted) ||
        label.toLowerCase().includes(wanted.toLowerCase()),
    );
    if (!found) {
      return { type: 'skip', step, reason: `"${wanted}" is not on screen.` };
    }
    return { type: 'run', step };
  }

  if (step.kind === 'tap_video') {
    if ((observation.videoCount ?? 0) <= 0) {
      return { type: 'skip', step, reason: 'No video is on screen.' };
    }
    return { type: 'run', step };
  }

  return { type: 'run', step };
}

/** Short reply shown in the card when the plan starts. */
export function agentPlanReply(plan: PhonePlan): string {
  const first = plan.steps[0];
  const target =
    first?.kind === 'open_app_name'
      ? String(first.args.name ?? 'the app')
      : first?.kind === 'open_app'
        ? String(first.args.packageName ?? 'the app')
        : 'this screen';
  return `Working on ${target}. Tap Stop to cancel.`;
}

export function agentPlanJson(plan: PhonePlan): string {
  return JSON.stringify(plan.steps);
}
