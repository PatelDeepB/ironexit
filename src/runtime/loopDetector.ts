/**
 * Pure repeated-line loop detector to halt runaway spinning agent outputs early.
 */

/** Stateful detector that flags consecutive identical non-empty output lines. */
export interface LoopDetector {
  readonly inspectChunk: (chunk: string) => boolean;
  readonly getMaxStreak: () => number;
}

/** Creates a detector that trips once the same non-empty line repeats `threshold` times. */
export function createLoopDetector(threshold: number): LoopDetector {
  let previousLine = "";
  let currentStreak = 0;
  let maxStreak = 0;
  let pendingFragment = "";

  return {
    inspectChunk(chunk: string): boolean {
      const combined = `${pendingFragment}${chunk}`;
      const parts = combined.split(/\r?\n/);
      pendingFragment = parts.pop() ?? "";
      for (const rawLine of parts) {
        const normalized = rawLine.trim();
        if (normalized.length === 0) {
          continue;
        }
        if (normalized === previousLine) {
          currentStreak += 1;
        } else {
          previousLine = normalized;
          currentStreak = 1;
        }
        if (currentStreak > maxStreak) {
          maxStreak = currentStreak;
        }
        if (currentStreak >= threshold) {
          return true;
        }
      }
      return false;
    },
    getMaxStreak(): number {
      return maxStreak;
    },
  };
}
