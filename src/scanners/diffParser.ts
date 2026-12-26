/**
 * Parses unified git diffs into structured added and removed line lists with line numbers.
 */

import type { DiffLine } from "../core/types.js";

/** Parsed added and removed lines for one unified diff section. */
export interface ParsedDiffLines {
  readonly addedLines: readonly DiffLine[];
  readonly removedLines: readonly DiffLine[];
}

const HUNK_HEADER_REGEX = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** Parses unified diff output for a single file into numbered added/removed lines. */
export function parseUnifiedDiff(diffText: string): ParsedDiffLines {
  const addedLines: DiffLine[] = [];
  const removedLines: DiffLine[] = [];
  let currentOldLine = 0;
  let currentNewLine = 0;
  let isInsideHunk = false;

  for (const rawLine of diffText.split(/\r?\n/)) {
    const hunkMatch = HUNK_HEADER_REGEX.exec(rawLine);
    if (hunkMatch !== null) {
      currentOldLine = Number.parseInt(hunkMatch[1] ?? "0", 10);
      currentNewLine = Number.parseInt(hunkMatch[2] ?? "0", 10);
      isInsideHunk = true;
      continue;
    }
    if (!isInsideHunk || rawLine.startsWith("\\ No newline")) {
      continue;
    }
    if (rawLine.startsWith("+")) {
      addedLines.push({ lineNumber: currentNewLine, content: rawLine.slice(1) });
      currentNewLine += 1;
    } else if (rawLine.startsWith("-")) {
      removedLines.push({ lineNumber: currentOldLine, content: rawLine.slice(1) });
      currentOldLine += 1;
    } else if (rawLine.startsWith(" ")) {
      currentOldLine += 1;
      currentNewLine += 1;
    }
  }

  return { addedLines, removedLines };
}

/** Converts raw file text into numbered added lines (used for untracked/added files). */
export function textToAddedLines(content: string): readonly DiffLine[] {
  if (content.length === 0) {
    return [];
  }
  return content.split(/\r?\n/).map((line, index) => ({
    lineNumber: index + 1,
    content: line,
  }));
}
