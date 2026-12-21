/**
 * Ongoing overlay notification content.
 *
 * When the bubble is hidden the notification says so and offers only
 * `Show bubble` and `Stop`; tapping the body restores the bubble without
 * opening the app. The content string doubles as the update throttle key, so
 * hiding the bubble always posts a fresh notification.
 *
 * Kotlin mirror: `FloatingAssistantService.buildNotification` and
 * `notificationKey`. Pure TypeScript so Jest can test it.
 */

import { firstLine, stripMarkdown } from './notifyText';

function replyPreview(reply: string): string {
  return firstLine(stripMarkdown(reply));
}

export type OverlayNotificationAction = 'show' | 'stop' | 'stopReply' | 'newChat' | 'close';

export interface OverlayNotificationInput {
  bubbleHidden: boolean;
  generating?: boolean;
  /** "thinking", "speaking", "reading" or "idle". */
  state?: string;
  lastReply?: string;
}

export interface OverlayNotificationModel {
  title: string;
  text: string;
  actions: OverlayNotificationAction[];
  /** What a tap on the notification body does. */
  contentAction: 'show' | 'openApp';
  /** Throttle key: changes whenever the shade must be updated. */
  key: string;
}

export const HIDDEN_BUBBLE_TEXT = 'Bubble hidden. Tap Show bubble to restore.';

export function overlayNotificationStatus(input: OverlayNotificationInput): string {
  if (input.generating) {
    return 'Thinking…';
  }
  const state = input.state ?? 'idle';
  if (state === 'speaking') {
    const preview = replyPreview(input.lastReply ?? '');
    return preview || 'Speaking…';
  }
  if (state === 'thinking') {
    return 'Thinking…';
  }
  if (state === 'searching') {
    return 'Searching web…';
  }
  if (state === 'reading') {
    return 'Reading screen…';
  }
  const preview = replyPreview(input.lastReply ?? '');
  return preview || 'Ready. Tap to open.';
}

export function buildOverlayNotification(
  input: OverlayNotificationInput,
): OverlayNotificationModel {
  if (input.bubbleHidden) {
    return {
      title: 'BD Assistant',
      text: HIDDEN_BUBBLE_TEXT,
      actions: ['show', 'stop'],
      contentAction: 'show',
      key: 'hidden',
    };
  }
  const text = overlayNotificationStatus(input);
  return {
    title: 'BD Assistant',
    text,
    actions: ['stopReply', 'newChat', 'close'],
    contentAction: 'openApp',
    key: `visible|${text}`,
  };
}
