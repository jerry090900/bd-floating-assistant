import { floatingBridge, isFloatingNativeAvailable } from '../floating/bridge';
import type { DebugLogSink } from './debugLogger';

/**
 * File sink for the persistent log. The Kotlin side appends to
 * `filesDir/floating-debug.log` and rotates it near 500 KB.
 */
export function createNativeDebugSink(): DebugLogSink {
  return {
    append(lines: string[]): void {
      if (!isFloatingNativeAvailable()) {
        return;
      }
      floatingBridge.appendDebugLog(lines);
    },
    clear(): Promise<boolean> {
      if (!isFloatingNativeAvailable()) {
        return Promise.resolve(false);
      }
      return floatingBridge.clearDebugLog();
    },
  };
}
