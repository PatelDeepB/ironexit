/**
 * Deterministic JSON formatter for CI integrations and machine pipelines.
 */

import type { BaselineReplayResult, RuleDefinition, ScanReport } from "../core/types.js";

/** Serializes a ScanReport as indented JSON. */
export function formatJsonReport(report: ScanReport): string {
  return JSON.stringify(report, null, 2);
}

/** Serializes the rule catalog as indented JSON. */
export function formatJsonRules(rules: readonly RuleDefinition[]): string {
  return JSON.stringify({ rules }, null, 2);
}

/** Serializes a BaselineReplayResult as indented JSON. */
export function formatJsonReplay(result: BaselineReplayResult): string {
  return JSON.stringify(result, null, 2);
}
