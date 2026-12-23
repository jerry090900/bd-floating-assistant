import { canonicalizeKeywords } from './fuzzy';

/**
 * Phone action rules for Rem: open an app by name, tap a button by text,
 * type into the active field.
 *
 * The same kinds and sensitive-action list live in
 * `android/.../FloatingActionExecutor.kt`. Everything here is pure, so the
 * confirmation rule is unit tested.
 */

export type PhoneActionKind =
  | 'tap'
  | 'tap_text'
  | 'type_text'
  | 'scroll'
  | 'back'
  | 'home'
  | 'open_app'
  | 'open_app_name';

export interface PhoneAction {
  kind: PhoneActionKind;
  args: Record<string, string | number>;
}

/** Command verbs, so "opn yotube" still opens YouTube. */
export const PHONE_KEYWORDS: readonly string[] = [
  'open',
  'launch',
  'start',
  'tap',
  'click',
  'type',
  'write',
  'scroll',
  'back',
  'home',
  'play',
  'search',
];

/** Apps that touch money, messages or security settings. */
const SENSITIVE_APPS = [
  'settings',
  'bank',
  'wallet',
  'pay',
  'upi',
  'checkout',
  'account',
  'gpay',
  'phonepe',
  'paytm',
  'messages',
  'mms',
  'sms',
  'whatsapp',
  'telegram',
  'gmail',
  'mail',
  'instagram',
  'facebook',
  'twitter',
  'amazon',
  'flipkart',
] as const;

const SENSITIVE_LABEL =
  /\b(send|delete|remove|erase|clear|pay|payment|buy|purchase|order|checkout|transfer|confirm|submit|post|tweet|share|call|subscribe|unsubscribe|log\s*out|sign\s*out|settings|password|account|book|donate|allow|grant|install|uninstall)\b/i;

export function isSensitiveApp(packageName: string): boolean {
  const clean = packageName.trim().toLowerCase();
  if (!clean) {
    return false;
  }
  return SENSITIVE_APPS.some(part => clean.includes(part));
}

export function isSensitiveLabel(label: string): boolean {
  return SENSITIVE_LABEL.test(label);
}

function cleanQuery(value: string): string {
  return value
    .replace(/^["']|["']$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Read a short, clear command. Returns null for normal chat, so Rem answers
 * a question instead of tapping a random button.
 */
export function parsePhoneCommand(text: string): PhoneAction | null {
  // Spell tolerance first: "opn yotube" -> "open yotube".
  const clean = canonicalizeKeywords(
    text.replace(/\s+/g, ' ').trim(),
    PHONE_KEYWORDS,
  );
  if (!clean || clean.length > 160) {
    return null;
  }
  const coordinates = clean.match(
    /^(?:please\s+)?tap\s+(?:at\s+)?(\d{1,5})\s*[, ]\s*(\d{1,5})$/i,
  );
  if (coordinates) {
    return {
      kind: 'tap',
      args: { x: Number(coordinates[1]), y: Number(coordinates[2]) },
    };
  }
  const scroll = clean.match(/^(?:please\s+)?scroll\s+(up|down)$/i);
  if (scroll) {
    return { kind: 'scroll', args: { direction: scroll[1].toLowerCase() } };
  }
  if (/^(?:please\s+)?(?:go\s+)?back$/i.test(clean)) {
    return { kind: 'back', args: {} };
  }
  if (/^(?:please\s+)?(?:go\s+)?home$/i.test(clean)) {
    return { kind: 'home', args: {} };
  }
  const tapText = clean.match(
    /^(?:please\s+)?tap(?:\s+on)?\s+(?:the\s+)?(.+)$/i,
  );
  if (tapText) {
    const label = cleanQuery(tapText[1]);
    if (!label) {
      return null;
    }
    return { kind: 'tap_text', args: { text: label } };
  }
  const type = clean.match(/^(?:please\s+)?type\s+(.+)$/i);
  if (type) {
    const value = type[1].trim();
    if (!value) {
      return null;
    }
    return { kind: 'type_text', args: { text: value.slice(0, 4000) } };
  }
  const open = clean.match(/^(?:please\s+)?(?:open|launch|start)\s+(.+)$/i);
  if (open) {
    // "open YouTube app" means the app named YouTube.
    const name = cleanQuery(open[1])
      .replace(/\s+(?:app|application)$/i, '')
      .trim()
    if (!name) {
      return null
    }
    // `open com.example.app` stays an explicit package request.
    if (/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/i.test(name)) {
      return { kind: 'open_app', args: { packageName: name } };
    }
    return { kind: 'open_app_name', args: { name } };
  }
  return null;
}

export interface ConfirmationContext {
  /** The package the user is in now. */
  packageName?: string;
  /** The app the action opens or touches. */
  targetPackage?: string;
}

/** A sensitive action always waits for one user tap in the card. */
export function needsConfirmation(
  action: PhoneAction,
  context: ConfirmationContext = {},
): boolean {
  const packageName = (context.packageName ?? '').toLowerCase();
  switch (action.kind) {
    case 'back':
    case 'home':
    case 'scroll':
      return false;
    case 'open_app':
      return isSensitiveApp(
        String(action.args.packageName ?? context.targetPackage ?? ''),
      );
    case 'open_app_name':
      return isSensitiveApp(String(action.args.name ?? ''));
    case 'type_text':
      return isSensitiveApp(packageName);
    case 'tap_text':
      return (
        isSensitiveLabel(String(action.args.text ?? '')) ||
        isSensitiveApp(packageName)
      );
    case 'tap':
      return isSensitiveApp(packageName);
    default:
      return false;
  }
}

/** Step pill text, for example `Opening YouTube…`. */
export function actionStepLabel(
  action: PhoneAction,
  appLabel?: string,
): string {
  switch (action.kind) {
    case 'open_app':
      return `Opening ${appLabel || String(action.args.packageName ?? 'app')}…`;
    case 'open_app_name':
      return `Opening ${appLabel || String(action.args.name ?? 'app')}…`;
    case 'tap_text':
      return `Tapping "${String(action.args.text ?? '')}"…`;
    case 'tap':
      return 'Tapping…';
    case 'type_text':
      return 'Typing…';
    case 'scroll':
      return `Scrolling ${String(action.args.direction ?? 'down')}…`;
    case 'back':
      return 'Going back…';
    case 'home':
      return 'Going home…';
    default:
      return 'Working…';
  }
}

export function actionArgsJson(action: PhoneAction): string {
  return JSON.stringify(action.args ?? {});
}

export function confirmationMessage(action: PhoneAction): string {
  switch (action.kind) {
    case 'tap_text':
      return `Confirm: tap "${String(action.args.text ?? '')}"?`;
    case 'open_app':
      return `Confirm: open ${String(action.args.packageName ?? 'this app')}?`;
    case 'open_app_name':
      return `Confirm: open ${String(action.args.name ?? 'this app')}?`;
    default:
      return 'Confirm: run this action?';
  }
}
