/**
 * Small spell tolerance for local commands.
 *
 * A voice transcript or a fast thumb often writes "opn yotube", "remider" or
 * "serch". Getting one letter wrong must not send the text to the model.
 *
 * Rules: short words (1-3 letters) must match exactly or with one edit, and
 * longer words may be off by two edits. That keeps real questions like
 * "what is a timer" a question, while "tmer" still means a timer.
 */

/** Levenshtein distance with two rolling rows (cheap for short words). */
export function levenshtein(a: string, b: string): number {
  const left = a.toLowerCase();
  const right = b.toLowerCase();
  if (left === right) {
    return 0;
  }
  if (left.length === 0) {
    return right.length;
  }
  if (right.length === 0) {
    return left.length;
  }
  let previous = new Array<number>(right.length + 1);
  let current = new Array<number>(right.length + 1);
  for (let j = 0; j <= right.length; j += 1) {
    previous[j] = j;
  }
  for (let i = 1; i <= left.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= right.length; j += 1) {
      const cost = left[i - 1] === right[j - 1] ? 0 : 1;
      current[j] = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + cost,
      );
    }
    const swap = previous;
    previous = current;
    current = swap;
  }
  return previous[right.length];
}

/**
 * Allowed edits for one word: 3-6 letters -> 1 edit, 7+ -> 2 edits.
 * Short words stay strict, so "send" is never read as "set" and "Chrome"
 * is never read as "home".
 */
export function allowedDistance(word: string): number {
  const clean = word.trim();
  if (clean.length >= 7) {
    return 2;
  }
  if (clean.length >= 3) {
    return 1;
  }
  return 0;
}

/** True when the two words are the same word, small typos allowed. */
export function fuzzyEquals(
  value: string,
  candidate: string,
  maxDistance?: number,
): boolean {
  const left = value.trim().toLowerCase();
  const right = candidate.trim().toLowerCase();
  if (!left || !right) {
    return false;
  }
  if (left === right) {
    return true;
  }
  if (Math.abs(left.length - right.length) > 3) {
    return false;
  }
  const limit = maxDistance ?? Math.max(allowedDistance(left), allowedDistance(right));
  if (limit <= 0) {
    return false;
  }
  return levenshtein(left, right) <= limit;
}

/**
 * The keyword a token most likely means, or null when nothing is close.
 * Exact matches always win over fuzzy matches.
 */
export function fuzzyKeyword(
  token: string,
  keywords: readonly string[],
  maxDistance?: number,
): string | null {
  const clean = token.trim().toLowerCase();
  if (!clean) {
    return null;
  }
  const exact = keywords.find(keyword => keyword === clean);
  if (exact) {
    return exact;
  }
  const limit = maxDistance ?? allowedDistance(clean);
  if (limit <= 0) {
    return null;
  }
  let best: string | null = null;
  let bestDistance = limit + 1;
  keywords.forEach(keyword => {
    if (keyword.length < 3) {
      return;
    }
    // The first letter must match: a typo keeps the first sound.
    if (keyword[0] !== clean[0]) {
      return;
    }
    const distance = levenshtein(clean, keyword);
    if (distance <= limit && distance < bestDistance) {
      best = keyword;
      bestDistance = distance;
    }
  });
  return best;
}

/**
 * Replace command words with their canonical spelling, so the existing
 * pattern rules read a clean sentence. Only the given keywords change, and
 * numbers are never touched.
 */
export function canonicalizeKeywords(
  text: string,
  keywords: readonly string[],
): string {
  return text
    .split(/\s+/)
    .filter(part => part.length > 0)
    .map(token => {
      if (/^[\d.,:+-]+$/.test(token)) {
        return token;
      }
      const matched = fuzzyKeyword(token, keywords);
      return matched ?? token;
    })
    .join(' ');
}
