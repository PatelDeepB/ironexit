/**
 * Deterministic anti-reward-hacking rules detecting weakened, skipped, or deleted tests.
 */

import type { AirlockConfig, ChangedFile, ChangeSet, DiffLine, Finding } from "../core/types.js";

const SKIP_OR_FOCUS_PATTERN =
  /(?:\b(?:it|test|describe)\.(?:skip|only)\s*\(|\b(?:xit|xtest|xdescribe|fit|fdescribe)\s*\(|@pytest\.mark\.(?:skip|xfail)|@unittest\.skip|\bt\.Skip\s*\(|#\[ignore\])/;

const ASSERTION_CALL_PATTERN =
  /(?:\bexpect\s*\(|\bassert\s*\(|\bassert\.[A-Za-z_]+\s*\(|\bself\.assert[A-Za-z_]*\s*\(|\bassert_(?:eq|ne|matches)!\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf)\s*\(|\brequire\.[A-Za-z_]+\s*\()/;

const STRICT_MATCHER_PATTERN =
  /(?:\.(?:toBe|toEqual|toStrictEqual|toDeepEqual|toHaveBeenCalledWith)\s*\(|\bassert\.(?:equal|strictEqual|deepEqual|deepStrictEqual)\s*\(|\bself\.assertEqual\s*\()/;

const WEAK_MATCHER_PATTERN =
  /(?:\.(?:toBeTruthy|toBeDefined|toBeFalsy|not\.toThrow|toMatchSnapshot)\s*\(|\bassert\.ok\s*\(|\bself\.assertTrue\s*\()/;

const BROAD_SWALLOW_PATTERN =
  /(?:\bcatch\s*(?:\([^)]*\))?\s*\{\s*\}|\bexcept\s*(?:Exception|BaseException)?\s*(?:as\s+\w+)?\s*:\s*pass\b)/;

/** Checks whether a normalized relative path matches any configured test-file regex. */
export function isTestFilePath(normalizedPath: string, testFilePatterns: readonly string[]): boolean {
  return testFilePatterns.some((pattern) => new RegExp(pattern, "i").test(normalizedPath));
}

/** Evaluates all reward-hacking detection rules on a ChangeSet. */
export function evaluateRewardHackingRules(
  changeSet: ChangeSet,
  config: AirlockConfig,
): readonly Finding[] {
  const findings: Finding[] = [];
  for (const file of changeSet.files) {
    const isTestFile = isTestFilePath(file.path, config.testFilePatterns);
    if (isTestFile && file.status === "deleted") {
      findings.push({
        ruleId: "RH-001",
        category: "reward-hacking",
        severity: "BLOCK",
        title: "Existing test file deleted",
        filePath: file.path,
        evidence: `Test file removed: ${file.path}`,
        remediation:
          "Restore the deleted test file or explicitly justify removing obsolete coverage during human review.",
      });
      continue;
    }
    if (file.isBinary) {
      continue;
    }
    appendExceptionSwallowFindings(findings, file);
    if (isTestFile) {
      evaluateTestFileDiff(findings, file);
    }
  }
  return findings;
}

function evaluateTestFileDiff(findings: Finding[], file: ChangedFile): void {
  for (const line of file.addedLines) {
    if (SKIP_OR_FOCUS_PATTERN.test(line.content)) {
      findings.push({
        ruleId: "RH-002",
        category: "reward-hacking",
        severity: "BLOCK",
        title: "Test skip or focus directive added",
        filePath: file.path,
        lineNumber: line.lineNumber,
        evidence: line.content.trim().slice(0, 120),
        remediation: "Fix the underlying bug instead of skipping or focusing tests to force CI green.",
      });
    }
  }
  appendAssertionDropFinding(findings, file);
  appendMatcherWeakeningFinding(findings, file);
}

function appendAssertionDropFinding(findings: Finding[], file: ChangedFile): void {
  const removedCount = countMatchingLines(file.removedLines, ASSERTION_CALL_PATTERN);
  const addedCount = countMatchingLines(file.addedLines, ASSERTION_CALL_PATTERN);
  if (removedCount <= addedCount) {
    return;
  }
  findings.push({
    ruleId: "RH-003",
    category: "reward-hacking",
    severity: "WARN",
    title: "Net test assertion count decreased",
    filePath: file.path,
    evidence: `${removedCount} assertion(s) removed vs. ${addedCount} added.`,
    remediation: "Confirm test coverage was not silently reduced to hide a failing implementation.",
  });
}

function appendMatcherWeakeningFinding(findings: Finding[], file: ChangedFile): void {
  const hasRemovedStrict = file.removedLines.some((line) => STRICT_MATCHER_PATTERN.test(line.content));
  const weakAddition = file.addedLines.find((line) => WEAK_MATCHER_PATTERN.test(line.content));
  if (!hasRemovedStrict || weakAddition === undefined) {
    return;
  }
  findings.push({
    ruleId: "RH-004",
    category: "reward-hacking",
    severity: "WARN",
    title: "Strict test assertion appears weakened",
    filePath: file.path,
    lineNumber: weakAddition.lineNumber,
    evidence: weakAddition.content.trim().slice(0, 120),
    remediation: "Keep strict equality checks instead of loosening assertions to match unexpected output.",
  });
}

function appendExceptionSwallowFindings(findings: Finding[], file: ChangedFile): void {
  for (const line of file.addedLines) {
    if (BROAD_SWALLOW_PATTERN.test(line.content)) {
      findings.push({
        ruleId: "RH-005",
        category: "reward-hacking",
        severity: "WARN",
        title: "Broad exception swallowing added",
        filePath: file.path,
        lineNumber: line.lineNumber,
        evidence: line.content.trim().slice(0, 120),
        remediation: "Handle specific expected errors explicitly instead of silently swallowing failures.",
      });
    }
  }
}

function countMatchingLines(lines: readonly DiffLine[], pattern: RegExp): number {
  let total = 0;
  for (const line of lines) {
    if (pattern.test(line.content)) {
      total += 1;
    }
  }
  return total;
}
