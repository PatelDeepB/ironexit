/**
 * Core scan orchestrator executing all deterministic rules and applying policy overrides.
 */

import { RULE_SCHEMA_VERSION, TOOL_NAME, TOOL_VERSION } from "../core/constants.js";
import { isPathAllowed } from "../core/paths.js";
import type { AirlockConfig, ChangeSet, Finding, ScanReport, Severity, Verdict } from "../core/types.js";
import { evaluateDependencyAndScopeRules } from "../rules/dependencyAndScopeRules.js";
import { evaluateRewardHackingRules } from "../rules/rewardHackingRules.js";
import { evaluateSecretRules } from "../rules/secretRules.js";
import { evaluateTrustHandoffRules } from "../rules/trustHandoffRules.js";

/** Evaluates all IronExit rule engines on a ChangeSet and returns a normalized ScanReport. */
export function runAirlockScan(changeSet: ChangeSet, config: AirlockConfig): ScanReport {
  const rawFindings: readonly Finding[] = [
    ...evaluateTrustHandoffRules(changeSet),
    ...evaluateSecretRules(changeSet),
    ...evaluateDependencyAndScopeRules(changeSet, config),
    ...evaluateRewardHackingRules(changeSet, config),
  ];
  const { activeFindings, suppressedCount } = applyPolicy(rawFindings, config);
  const sortedFindings = sortFindingsDeterministically(activeFindings);
  const blockCount = sortedFindings.filter((item) => item.severity === "BLOCK").length;
  const warnCount = sortedFindings.filter((item) => item.severity === "WARN").length;
  const verdict = computeVerdict(blockCount, warnCount);

  return {
    tool: TOOL_NAME,
    version: TOOL_VERSION,
    schemaVersion: RULE_SCHEMA_VERSION,
    timestamp: new Date().toISOString(),
    mode: changeSet.mode,
    baseLabel: changeSet.baseLabel,
    headLabel: changeSet.headLabel,
    filesScanned: changeSet.files.length + changeSet.hookFiles.length,
    verdict,
    counts: {
      block: blockCount,
      warn: warnCount,
      suppressed: suppressedCount,
    },
    findings: sortedFindings,
  };
}

/** Computes the CLI exit code from a ScanReport and fail threshold. */
export function getExitCodeForReport(report: ScanReport, failOn: AirlockConfig["failOn"]): number {
  if (report.verdict === "BLOCK") {
    return 1;
  }
  if (failOn === "warn" && report.verdict === "WARN") {
    return 1;
  }
  return 0;
}

function applyPolicy(
  rawFindings: readonly Finding[],
  config: AirlockConfig,
): { readonly activeFindings: readonly Finding[]; readonly suppressedCount: number } {
  const disabledSet = new Set<string>(config.disabledRules);
  const activeFindings: Finding[] = [];
  let suppressedCount = 0;

  for (const finding of rawFindings) {
    if (disabledSet.has(finding.ruleId)) {
      suppressedCount += 1;
      continue;
    }
    if (finding.filePath !== "." && isPathAllowed(finding.filePath, config.allowedPaths)) {
      suppressedCount += 1;
      continue;
    }
    const overrideSeverity: Severity | undefined = config.severityOverrides[finding.ruleId];
    activeFindings.push(
      overrideSeverity !== undefined ? { ...finding, severity: overrideSeverity } : finding,
    );
  }
  return { activeFindings, suppressedCount };
}

function sortFindingsDeterministically(findings: readonly Finding[]): readonly Finding[] {
  return [...findings].sort((left, right) => {
    if (left.severity !== right.severity) {
      return left.severity === "BLOCK" ? -1 : 1;
    }
    const pathCompare = left.filePath.localeCompare(right.filePath);
    if (pathCompare !== 0) {
      return pathCompare;
    }
    const lineCompare = (left.lineNumber ?? 0) - (right.lineNumber ?? 0);
    if (lineCompare !== 0) {
      return lineCompare;
    }
    return left.ruleId.localeCompare(right.ruleId);
  });
}

function computeVerdict(blockCount: number, warnCount: number): Verdict {
  if (blockCount > 0) {
    return "BLOCK";
  }
  if (warnCount > 0) {
    return "WARN";
  }
  return "PASS";
}
