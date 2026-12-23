/**
 * Local daily-use intents: timers, alarms, reminders, YouTube, Maps and
 * message drafts.
 *
 * Every rule here is answered on the phone before the model is called, so
 * "set a 5 minute timer" works offline and costs no tokens. The overlay runs
 * the matching Android intent (`FloatingDailyIntentLauncher.kt`) and shows the
 * short reply text below. Nothing is sent without the user's own tap in the
 * target app.
 */

import { canonicalizeKeywords } from './fuzzy';

export type DailyIntentKind =
  | 'timer'
  | 'alarm'
  | 'reminder'
  | 'youtube_search'
  | 'maps_directions'
  | 'compose_email'
  | 'compose_message';

export interface DailyIntent {
  kind: DailyIntentKind;
  args: Record<string, string | number>;
  /** Short text shown in the card, or spoken when the card is closed. */
  reply: string;
}

/** Command words, so "tmer", "alrm", "remider" and "serch" still work. */
export const DAILY_KEYWORDS: readonly string[] = [
  'set',
  'start',
  'put',
  'timer',
  'alarm',
  'remind',
  'reminder',
  'search',
  'directions',
  'navigate',
  'youtube',
  'wake',
  'play',
  'email',
  'message',
  'compose',
];

function cleanText(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

const TIMER_UNITS: Record<string, number> = {
  second: 1,
  seconds: 1,
  sec: 1,
  secs: 1,
  minute: 60,
  minutes: 60,
  min: 60,
  mins: 60,
  hour: 3600,
  hours: 3600,
  hr: 3600,
  hrs: 3600,
};

const UNIT = '(seconds?|secs?|minutes?|mins?|hours?|hrs?)';

function timerIntent(amount: string, unitText: string): DailyIntent | null {
  const count = Number(amount);
  const unit = TIMER_UNITS[unitText.toLowerCase()];
  if (!Number.isFinite(count) || count <= 0 || count > 600 || !unit) {
    return null;
  }
  const seconds = Math.round(count * unit);
  if (seconds <= 0 || seconds > 24 * 3600) {
    return null;
  }
  const label =
    count === 1
      ? `1 ${unitText.toLowerCase().replace(/s$/, '')}`
      : `${count} ${unitText.toLowerCase()}`;
  return {
    kind: 'timer',
    args: { seconds, message: `BD Assistant timer (${label})` },
    reply: `Timer set for ${label.replace(/^(\d+) (second|minute|hour)$/, '$1 $2s')}.`,
  };
}

/** Parse "7", "7:30", "7 pm" or "19:05" into hour and minute. */
function parseClockTime(value: string): { hour: number; minute: number } | null {
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(cleanText(value));
  if (!match) {
    return null;
  }
  let hour = Number(match[1]);
  const minute = match[2] ? Number(match[2]) : 0;
  const meridiem = match[3]?.toLowerCase();
  if (minute > 59) {
    return null;
  }
  if (meridiem) {
    if (hour < 1 || hour > 12) {
      return null;
    }
    if (meridiem === 'pm' && hour !== 12) {
      hour += 12;
    }
    if (meridiem === 'am' && hour === 12) {
      hour = 0;
    }
  } else if (hour > 23) {
    return null;
  }
  return { hour, minute };
}

function clockLabel(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

/**
 * Read one clear daily command. Returns null for normal chat, so the model
 * answers real questions.
 */
export function parseDailyIntent(text: string): DailyIntent | null {
  // Spell tolerance first: "tmer" -> "timer", "serch" -> "search".
  const clean = canonicalizeKeywords(
    cleanText(typeof text === 'string' ? text : ''),
    DAILY_KEYWORDS,
  );
  if (!clean || clean.length > 160) {
    return null;
  }

  // A short reminder is a countdown timer with the label "Reminder".
  const reminderTimer = new RegExp(
    `^(?:please\\s+)?(?:set|start|put)(?:\\s+a|\\s+an)?\\s+reminder\\s+for\\s+(\\d{1,3})\\s*${UNIT}$`,
    'i',
  ).exec(clean);
  if (reminderTimer) {
    const timer = timerIntent(reminderTimer[1], reminderTimer[2]);
    if (timer) {
      return {
        kind: 'timer',
        args: { ...timer.args, message: 'Reminder' },
        reply: timer.reply.replace(/^Timer set for/, 'Reminder set for'),
      };
    }
  }

  // Timers: "set a 5 minute timer", "set timer for 5 minutes",
  // "start a 30 second timer", "timer for 2 hours".
  const timer = new RegExp(
    `^(?:please\\s+)?(?:set|start|put)(?:\\s+up)?(?:\\s+a|\\s+an)?(?:\\s+a)?\\s+(\\d{1,3})\\s*${UNIT}\\s+timer$`,
    'i',
  ).exec(clean) ??
    new RegExp(
      `^(?:please\\s+)?(?:set|start)(?:\\s+a|\\s+an)?\\s+timer\\s+for\\s+(\\d{1,3})\\s*${UNIT}$`,
      'i',
    ).exec(clean) ??
    new RegExp(`^(\\d{1,3})\\s*${UNIT}\\s+timer$`, 'i').exec(clean);
  if (timer) {
    return timerIntent(timer[1], timer[2]);
  }

  // Alarms: "set an alarm for 7:30 am", "wake me up at 6".
  const alarm =
    /^(?:please\s+)?(?:set\s+(?:an?\s+)?alarm(?:\s+for)?|wake\s+me\s+up(?:\s+at)?)\s+(.+)$/i.exec(
      clean,
    );
  if (alarm) {
    const time = parseClockTime(alarm[1]);
    if (time) {
      return {
        kind: 'alarm',
        args: {
          hour: time.hour,
          minute: time.minute,
          message: 'BD Assistant alarm',
        },
        reply: `Alarm set for ${clockLabel(time.hour, time.minute)}.`,
      };
    }
  }

  // Reminders: "remind me to call mom", "reminder me to pay the bill at 6 pm".
  const reminder =
    /^(?:please\s+)?remind(?:er)?\s+me\s+(?:to\s+)?(.+)$/i.exec(clean);
  if (reminder) {
    const body = cleanText(reminder[1]);
    if (!body) {
      return null;
    }
    const timeMatch = /\s+at\s+(.+)$/i.exec(body);
    const args: Record<string, string | number> = {};
    let title = body;
    if (timeMatch) {
      const candidate = parseClockTime(timeMatch[1]);
      if (candidate) {
        title = cleanText(body.slice(0, timeMatch.index));
        args.hour = candidate.hour;
        args.minute = candidate.minute;
      }
    }
    if (!title) {
      return null;
    }
    args.title = title.slice(0, 200);
    return {
      kind: 'reminder',
      args,
      reply: 'Opening the calendar with your reminder.',
    };
  }

  // YouTube: "search YouTube for lo-fi beats".
  const youtube =
    /^(?:please\s+)?(?:search\s+(?:on\s+)?youtube(?:\s+for)?|youtube\s+search(?:\s+for)?|play\s+on\s+youtube)\s+(.+)$/i.exec(
      clean,
    );
  if (youtube) {
    const query = cleanText(youtube[1]);
    if (query) {
      return {
        kind: 'youtube_search',
        args: { query },
        reply: `Searching YouTube for ${query}.`,
      };
    }
  }

  // Maps: "directions to the airport", "navigate to MG Road".
  const maps =
    /^(?:please\s+)?(?:get\s+)?(?:directions|navigate|take\s+me)\s+to\s+(.+)$/i.exec(
      clean,
    );
  if (maps) {
    const place = cleanText(maps[1]);
    if (place) {
      return {
        kind: 'maps_directions',
        args: { place },
        reply: `Opening directions to ${place}.`,
      };
    }
  }

  // Email draft. The user always taps Send in the mail app.
  const email =
    /^(?:please\s+)?(?:send\s+(?:an?\s+)?e-?mail\s+to|e-?mail|compose\s+(?:an?\s+)?e-?mail\s+to)\s+([^\s@]+@[^\s@]+\.[^\s@]+)(?:\s+(?:about|saying|with)\s+(.+))?$/i.exec(
      clean,
    );
  if (email) {
    const to = email[1];
    const body = cleanText(email[2] ?? '');
    return {
      kind: 'compose_email',
      args: { to, subject: body.slice(0, 120), body: body.slice(0, 1000) },
      reply: 'Email draft opened. Tap Send in your mail app to send it.',
    };
  }

  // Message draft: "send a message to 9876543210 saying I am late".
  const message =
    /^(?:please\s+)?(?:send\s+(?:a\s+)?(?:text\s+)?message\s+to|text|message)\s+(\+?[\d][\d\s-]{5,15})(?:\s+(?:saying|about|with)\s+(.+))?$/i.exec(
      clean,
    );
  if (message) {
    const to = message[1].replace(/[\s-]/g, '');
    const body = cleanText(message[2] ?? '');
    return {
      kind: 'compose_message',
      args: { to, body: body.slice(0, 1000) },
      reply: 'Message draft opened. Tap Send in your app to send it.',
    };
  }

  return null;
}

/** Text shown for a local math answer. */
export function mathReply(expression: string, result: string): string {
  return `${cleanText(expression)} = ${result}`;
}
