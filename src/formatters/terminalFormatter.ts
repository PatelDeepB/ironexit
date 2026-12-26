/**
 * Human-readable terminal formatter honoring NO_COLOR and cross-platform consoles.
 */

import type { BaselineReplayResult, Finding, RuleDefinition, ScanReport } from "../core/types.js";

const ANSI = {
  reset: "\x1b[0m",
  bold: "\x1b[1m",
  dim: "\x1b[2m",
  red: "\x1b[31m",
  green: "\x1b[32m",
  yellow: "\x1b[33m",
  cyan: "\x1b[36m",
} as const;

/** Formats a ScanReport for concise, high-signal terminal output. */
export function formatTerminalReport(report: ScanReport, useColor: boolean): string {
  const paint = createPainter(useColor);
  const lines: string[] = [];
  const headerBadge = formatVerdictBadge(report.verdict, paint);

  lines.push(`${paint.bold("IRONEXIT AIRLOCK")}  ${headerBadge}`);
  lines.push(
    paint.dim(
      `mode=${report.mode}  base=${report.baseLabel}  head=${report.headLabel}  files=${report.filesScanned}`,
    ),
  );
  lines.push("");

  if (report.findings.length === 0) {
    lines.push(paint.green("[OK] No trust-handoff, secret, dependency, or reward-hacking issues found."));
  } else {
    for (const finding of report.findings) {
      lines.push(...formatSingleFinding(finding, paint));
    }
  }

  lines.push(
    paint.dim(
      `Summary: ${report.counts.block} block, ${report.counts.warn} warn, ${report.counts.suppressed} suppressed`,
    ),
  );
  return lines.join("\n");
}

/** Formats the registered rule catalog for `ironexit rules`. */
export function formatRulesTable(rules: readonly RuleDefinition[], useColor: boolean): string {
  const paint = createPainter(useColor);
  const lines: string[] = [paint.bold("ID       SEV    CATEGORY        TITLE")];
  lines.push(paint.dim("-------  -----  --------------  --------------------------------------"));
  for (const rule of rules) {
    const sevLabel =
      rule.defaultSeverity === "BLOCK"
        ? paint.red(rule.defaultSeverity.padEnd(5))
        : paint.yellow(rule.defaultSeverity.padEnd(5));
    lines.push(`${rule.id.padEnd(7)}  ${sevLabel}  ${rule.category.padEnd(14)}  ${rule.title}`);
  }
  return lines.join("\n");
}

/** Formats the outcome of a baseline test replay execution. */
export function formatReplayResult(result: BaselineReplayResult, useColor: boolean): string {
  const paint = createPainter(useColor);
  const badge = result.isPassed ? paint.green("[PASS]") : paint.red("[BLOCK]");
  const lines: string[] = [
    `${paint.bold("IRONEXIT BASELINE REPLAY")}  ${badge}`,
    paint.dim(
      `base=${result.baseRef}  head=${result.headRef}  restored=${result.testFilesRestored.length} test file(s)  duration=${result.durationMs}ms`,
    ),
  ];
  if (result.isTimedOut) {
    lines.push(paint.red("Replay timed out before completing."));
  } else if (!result.isPassed) {
    lines.push(
      paint.red(
        `Unmodified base tests failed against head code (exit ${result.exitCode}). Check for reward hacking or regressions.`,
      ),
    );
  }
  if (result.outputTail.trim().length > 0 && !result.isPassed) {
    lines.push("");
    lines.push(result.outputTail.trim());
  }
  return lines.join("\n");
}

interface Painter {
  readonly bold: (text: string) => string;
  readonly dim: (text: string) => string;
  readonly red: (text: string) => string;
  readonly green: (text: string) => string;
  readonly yellow: (text: string) => string;
  readonly cyan: (text: string) => string;
}

function createPainter(useColor: boolean): Painter {
  const wrap = (code: string) => (text: string) => (useColor ? `${code}${text}${ANSI.reset}` : text);
  return {
    bold: wrap(ANSI.bold),
    dim: wrap(ANSI.dim),
    red: wrap(ANSI.red),
    green: wrap(ANSI.green),
    yellow: wrap(ANSI.yellow),
    cyan: wrap(ANSI.cyan),
  };
}

function formatVerdictBadge(verdict: ScanReport["verdict"], paint: Painter): string {
  if (verdict === "BLOCK") {
    return paint.red(paint.bold("[BLOCK]"));
  }
  if (verdict === "WARN") {
    return paint.yellow(paint.bold("[WARN]"));
  }
  return paint.green(paint.bold("[PASS]"));
}

function formatSingleFinding(finding: Finding, paint: Painter): readonly string[] {
  const badge = finding.severity === "BLOCK" ? paint.red("[BLOCK]") : paint.yellow("[WARN] ");
  const location =
    finding.lineNumber !== undefined ? `${finding.filePath}:${finding.lineNumber}` : finding.filePath;
  return [
    `${badge} ${paint.bold(finding.ruleId)}  ${finding.title}`,
    `        ${paint.cyan(location)}`,
    `        ${finding.evidence}`,
    `        ${paint.dim(`Fix: ${finding.remediation}`)}`,
    "",
  ];
}
