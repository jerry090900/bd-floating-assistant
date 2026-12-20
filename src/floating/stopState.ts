/**
 * Stop-button resolution.
 *
 * Pressing Stop must never leave the card on "Stopping…". The host always
 * resolves the turn at once: keep the partial answer when there is one,
 * otherwise fail with a short message. The card then leaves the generating
 * state before the next prompt arrives.
 */

export type StopOutcome =
  | { kind: 'partial'; reply: string; message: string }
  | { kind: 'failed'; message: string };

export const STOPPED_MESSAGE = 'Stopped.';

/** Decide what to show after a user Stop. */
export function resolveStopOutcome(accumulated: string): StopOutcome {
  const partial = String(accumulated ?? '').trim();
  if (partial) {
    return { kind: 'partial', reply: partial, message: STOPPED_MESSAGE };
  }
  return { kind: 'failed', message: STOPPED_MESSAGE };
}
