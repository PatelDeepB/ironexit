/**
 * Public programmatic API exports for the `ironexit` package.
 */

export { createDefaultConfig, loadConfig } from "./config/loadConfig.js";
export {
  AirlockError,
  ConfigValidationError,
  GitExecutionError,
  InvalidArgumentError,
  ProxyExecutionError,
  ReplayExecutionError,
  RuntimeExecutionError,
  WorkspaceSnapshotError,
} from "./core/errors.js";
export type {
  AirlockConfig,
  BaselineReplayResult,
  ChangedFile,
  ChangeSet,
  Finding,
  ProxyUsageSnapshot,
  RuleDefinition,
  RuntimeAbortReason,
  RuntimeRunResult,
  SandboxBackendKind,
  ScanReport,
  Severity,
  Verdict,
} from "./core/types.js";
export { formatJsonReplay, formatJsonReport, formatJsonRules } from "./formatters/jsonFormatter.js";
export { formatSarifReport } from "./formatters/sarifFormatter.js";
export { formatReplayResult, formatRulesTable, formatTerminalReport } from "./formatters/terminalFormatter.js";
export { startBudgetProxy, type BudgetProxyOptions, type ProxyEvent, type RunningBudgetProxy } from "./proxy/budgetProxy.js";
export { createLoopDetector } from "./runtime/loopDetector.js";
export { buildRuntimeEnv, runInAirlock, type RuntimeRunOptions } from "./runtime/runtimeRunner.js";
export { buildSandboxCommand, detectRuntimeCapabilities, type RuntimeCapabilities } from "./runtime/sandboxBackend.js";
export { runBaselineTestReplay } from "./replay/baselineReplay.js";
export { RULE_CATALOG } from "./rules/catalog.js";
export { getExitCodeForReport, runAirlockScan } from "./scan/runAirlockScan.js";
export { collectGitChangeSet } from "./scanners/gitScanner.js";
export {
  createWorkspaceSnapshot,
  diffAgainstSnapshot,
  loadSnapshot,
  saveSnapshot,
} from "./scanners/snapshotScanner.js";
