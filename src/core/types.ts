/**
 * Strict domain types shared across scanners, rules, formatters, and CLI handlers.
 */

export type Severity = "BLOCK" | "WARN";
export type Verdict = "PASS" | "WARN" | "BLOCK";
export type ChangeStatus = "added" | "modified" | "deleted" | "renamed" | "symlink";
export type OutputFormat = "terminal" | "json" | "sarif";
export type FailThreshold = "block" | "warn";

export type RuleCategory =
  | "trust-handoff"
  | "secret"
  | "dependency"
  | "scope"
  | "reward-hacking";

/** Single changed line extracted from a unified diff or snapshot comparison. */
export interface DiffLine {
  readonly lineNumber: number;
  readonly content: string;
}

/** Normalized representation of one changed file entering the Airlock exit gate. */
export interface ChangedFile {
  readonly path: string;
  readonly previousPath?: string;
  readonly status: ChangeStatus;
  readonly isBinary: boolean;
  readonly isSymlink: boolean;
  readonly symlinkTarget?: string;
  readonly sizeBytes: number;
  readonly addedLines: readonly DiffLine[];
  readonly removedLines: readonly DiffLine[];
}

/** Metadata about the entire diff entering evaluation. */
export interface ChangeSet {
  readonly repoRoot: string;
  readonly mode: "git-ref" | "git-working-tree" | "snapshot";
  readonly baseLabel: string;
  readonly headLabel: string;
  readonly files: readonly ChangedFile[];
  readonly hookFiles: readonly ChangedFile[];
  readonly baseManifests: Readonly<Record<string, string>>;
  readonly headManifests: Readonly<Record<string, string>>;
}

/** Immutable finding emitted by a deterministic Airlock rule. */
export interface Finding {
  readonly ruleId: string;
  readonly category: RuleCategory;
  readonly severity: Severity;
  readonly title: string;
  readonly filePath: string;
  readonly lineNumber?: number;
  readonly evidence: string;
  readonly remediation: string;
}

/** Metadata describing one registered Airlock rule for docs and `ironexit rules`. */
export interface RuleDefinition {
  readonly id: string;
  readonly category: RuleCategory;
  readonly defaultSeverity: Severity;
  readonly title: string;
  readonly summary: string;
}

/** Validated `.ironexit.json` policy configuration. */
export interface AirlockConfig {
  readonly failOn: FailThreshold;
  readonly disabledRules: readonly string[];
  readonly allowedPaths: readonly string[];
  readonly allowedPackages: readonly string[];
  readonly maxAddedLinesWarning: number;
  readonly maxModifiedFilesWarning: number;
  readonly maxFileSizeBytes: number;
  readonly severityOverrides: Readonly<Record<string, Severity>>;
  readonly testFilePatterns: readonly string[];
  readonly ignoredDirectories: readonly string[];
}

/** Final immutable report returned by `runAirlockScan`. */
export interface ScanReport {
  readonly tool: string;
  readonly version: string;
  readonly schemaVersion: string;
  readonly timestamp: string;
  readonly mode: ChangeSet["mode"];
  readonly baseLabel: string;
  readonly headLabel: string;
  readonly filesScanned: number;
  readonly verdict: Verdict;
  readonly counts: {
    readonly block: number;
    readonly warn: number;
    readonly suppressed: number;
  };
  readonly findings: readonly Finding[];
}

/** Result of executing base-commit tests against head-commit source code. */
export interface BaselineReplayResult {
  readonly isPassed: boolean;
  readonly baseRef: string;
  readonly headRef: string;
  readonly testFilesRestored: readonly string[];
  readonly exitCode: number;
  readonly isTimedOut: boolean;
  readonly durationMs: number;
  readonly outputTail: string;
}

export type SandboxBackendKind = "bubblewrap" | "seatbelt" | "scrubbed-env";
export type RuntimeAbortReason = "none" | "timeout" | "disk-limit" | "loop-detected";

/** Outcome of running a command inside `ironexit run` with circuit breakers and exit scan. */
export interface RuntimeRunResult {
  readonly backend: SandboxBackendKind;
  readonly isolationNote: string;
  readonly commandExitCode: number;
  readonly abortReason: RuntimeAbortReason;
  readonly durationMs: number;
  readonly workspaceGrowthBytes: number;
  readonly scanReport: ScanReport;
}

/** Live counters returned by the local API budget proxy. */
export interface ProxyUsageSnapshot {
  readonly requests: number;
  readonly blockedRequests: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly estimatedUsd: number;
  readonly anomalyWarnings: number;
}
