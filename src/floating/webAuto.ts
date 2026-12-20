/**
 * Smart web search ("Web: Auto").
 *
 * Auto keeps normal chat fast: a short greeting or a thank-you never starts a
 * network search. A question about live facts (news, weather, prices, scores)
 * starts one. On always searches, Off never searches.
 */

import type { WebSearchMode } from './webSearchPrefs';

const GREETINGS = new Set([
  'hi',
  'hii',
  'hey',
  'hello',
  'yo',
  'sup',
  'there',
  'thanks',
  'thank',
  'thanx',
  'thx',
  'ok',
  'okay',
  'k',
  'cool',
  'nice',
  'great',
  'good',
  'morning',
  'night',
  'bye',
  'goodbye',
  'lol',
  'haha',
  'yes',
  'no',
  'sure',
]);

/** Words that normally mean "I need live information". */
const LIVE_FACT_HINTS = [
  'news',
  'headline',
  'weather',
  'forecast',
  'temperature',
  'forecast rain',
  'price',
  'cost',
  'how much',
  'rate',
  'exchange',
  'stock',
  'share price',
  'market',
  'crypto',
  'bitcoin',
  'score',
  'scores',
  'match',
  'fixture',
  'who won',
  'standing',
  'today',
  'tonight',
  'tomorrow',
  'latest',
  'current',
  'currently',
  'right now',
  'recent',
  'release',
  'released',
  'launch',
  'update',
  'version',
  'trending',
  'breaking',
  'election',
  'result',
  'results',
  'schedule',
  'traffic',
  'flight',
  'salary',
  'population',
  'lookup',
  'search',
  'google',
  'web',
];

/** Two-token greetings such as "good morning" read as one casual turn. */
function normalizeTurn(prompt: string): string {
  return prompt
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True for a very short greeting/acknowledgement turn. */
export function isCasualTurn(prompt: string): boolean {
  const clean = normalizeTurn(prompt);
  if (!clean) {
    return true;
  }
  const words = clean.split(' ');
  if (words.length > 3) {
    return false;
  }
  if (GREETINGS.has(clean)) {
    return true;
  }
  const first = words[0];
  const second = words[1] ?? '';
  if (GREETINGS.has(first) && (second === '' || GREETINGS.has(second))) {
    return true;
  }
  return words.every(word => GREETINGS.has(word));
}

/** True when the prompt asks for live or current facts. */
export function asksForLiveInfo(prompt: string): boolean {
  const clean = normalizeTurn(prompt);
  if (!clean) {
    return false;
  }
  return LIVE_FACT_HINTS.some(hint => clean.includes(hint));
}

/**
 * Decide one turn. `on` and `off` are obeyed exactly; `auto` searches only a
 * real question that asks for live facts.
 */
export function shouldSearchWeb(prompt: string, mode: WebSearchMode): boolean {
  const clean = prompt.trim();
  if (!clean) {
    return false;
  }
  if (mode === 'on') {
    return true;
  }
  if (mode === 'off') {
    return false;
  }
  if (isCasualTurn(clean)) {
    return false;
  }
  return asksForLiveInfo(clean);
}
