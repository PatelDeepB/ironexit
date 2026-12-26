/**
 * Command execution handlers returning structured stdout, stderr, and exit codes.
 */

import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { createDefaultConfig, loadConfig } from "../config/loadConfig.js";
import {
  DEFAULT_CONFIG_FILENAME,
  EXIT_CODE_BLOCK,
  EXIT_CODE_PASS,
  TOOL_NAME,
  TOOL_VERSION,
} from "../core/constants.js";
import { ConfigValidationError } from "../core/errors.js";
import type { AirlockConfig, OutputFormat, ScanReport } from "../core/types.js";
import { formatJsonReplay, formatJsonReport, formatJsonRules } from "../formatters/jsonFormatter.js";
import { formatSarifReport } from "../formatters/sarifFormatter.js";
import {
  formatReplayResult,
  formatRulesTable,
  formatTerminalReport,
} from "../formatters/terminalFormatter.js";
import { runBaselineTestReplay } from "../replay/baselineReplay.js";
import { RULE_CATALOG } from "../rules/catalog.js";
import { getExitCodeForReport, runAirlockScan } from "../scan/runAirlockScan.js";
import { collectGitChangeSet } from "../scanners/gitScanner.js";
import {
  createWorkspaceSnapshot,
  diffAgainstSnapshot,
  loadSnapshot,
  saveSnapshot,
} from "../scanners/snapshotScanner.js";
import type { ParsedCommand } from "./parseArgs.js";
import { executeRuntimeCommand } from "./runtimeCommands.js";

/** Result returned by every CLI command handler. */
export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

const HELP_TEXT = [
  `${TOOL_NAME} v${TOOL_VERSION} - Zero-LLM deterministic exit airlock for AI coding agents`,
  "",
  "Usage:",
  "  ironexit scan [options]                Scan git diff, untracked files, and .git hooks",
  "  ironexit snapshot [options]            Capture pre-agent workspace hash snapshot",
  "  ironexit verify [options]              Verify workspace against saved snapshot",
  "  ironexit replay [options] -- <cmd...>  Run unmodified base tests against head code",
  "  ironexit init [--repo .] [--force]     Create a default .ironexit.json policy file",
  "  ironexit rules [--format json]         List all registered IronExit rules",
  "  ironexit run [options] -- <cmd...>     Run an agent under circuit breakers + post-run scan",
  "  ironexit proxy [options]               Start local loopback API budget & anomaly proxy",
  "  ironexit doctor [--repo .]             Check Node, Git, OS sandbox backends, and config",
  "",
  "Common options:",
  "  --repo <path>          Repository or workspace path (default: .)",
  "  --base <ref>           Base git ref (scan: HEAD, replay: main)",
  "  --head <ref>           Optional target git ref (omit in scan for working tree)",
  "  --format <fmt>         terminal | json | sarif (default: terminal)",
  "  --fail-on <sev>        block | warn (overrides config failOn)",
  "  --config <path>        Path to .ironexit.json",
  "  --no-color             Disable ANSI color output",
  "  --out / --snapshot     Snapshot file path (default: .ironexit-snapshot.json)",
  "  --timeout <ms>         Replay or run timeout in milliseconds",
  "  --allow-env <A,B>      Env vars to keep inside `run` (all secret-like vars scrubbed by default)",
  "  --max-growth-mb <n>    Workspace disk-growth kill switch for `run` (default: 250)",
  "  --max-usd <n>          Hard USD cap for `proxy` (default: 10)",
  "  --upstream <url>       Target API URL for `proxy` (default: https://api.anthropic.com)",
].join("\n");

/** Dispatches a validated CLI command and returns output without exiting the process. */
export async function executeCommand(command: ParsedCommand): Promise<CommandResult> {
  switch (command.kind) {
    case "help":
      return { exitCode: EXIT_CODE_PASS, stdout: HELP_TEXT, stderr: "" };
    case "version":
      return { exitCode: EXIT_CODE_PASS, stdout: `${TOOL_NAME} ${TOOL_VERSION}`, stderr: "" };
    case "rules":
      return handleRules(command.format, !command.isColorDisabled);
    case "init":
      return handleInit(command.repoRoot, command.isForce);
    case "snapshot":
      return handleSnapshot(command);
    case "verify":
      return handleVerify(command);
    case "scan":
      return handleScan(command);
    case "replay":
      return handleReplay(command);
    case "run":
    case "proxy":
    case "doctor":
      return executeRuntimeCommand(command);
  }
}

function handleRules(format: "terminal" | "json", useColor: boolean): CommandResult {
  const stdout =
    format === "json" ? formatJsonRules(RULE_CATALOG) : formatRulesTable(RULE_CATALOG, useColor);
  return { exitCode: EXIT_CODE_PASS, stdout, stderr: "" };
}

function handleInit(repoRoot: string, isForce: boolean): CommandResult {
  const targetPath = resolve(repoRoot, DEFAULT_CONFIG_FILENAME);
  if (existsSync(targetPath) && !isForce) {
    throw new ConfigValidationError(
      `${DEFAULT_CONFIG_FILENAME} already exists at ${targetPath}. Pass --force to overwrite.`,
    );
  }
  writeFileSync(targetPath, `${JSON.stringify(createDefaultConfig(), null, 2)}\n`, "utf8");
  return {
    exitCode: EXIT_CODE_PASS,
    stdout: `Created default policy file: ${targetPath}`,
    stderr: "",
  };
}

function handleSnapshot(command: Extract<ParsedCommand, { readonly kind: "snapshot" }>): CommandResult {
  const config = loadConfig({
    repoRoot: command.repoRoot,
    ...(command.configPath !== undefined ? { configPath: command.configPath } : {}),
  });
  const snapshot = createWorkspaceSnapshot({
    rootPath: command.repoRoot,
    ignoredDirectories: config.ignoredDirectories,
  });
  saveSnapshot(snapshot, command.outputPath);
  const fileCount = Object.keys(snapshot.entries).length;
  return {
    exitCode: EXIT_CODE_PASS,
    stdout: `Saved snapshot (${fileCount} files) to ${resolve(command.outputPath)}`,
    stderr: "",
  };
}

function handleVerify(command: Extract<ParsedCommand, { readonly kind: "verify" }>): CommandResult {
  const config = loadConfig({
    repoRoot: command.repoRoot,
    ...(command.configPath !== undefined ? { configPath: command.configPath } : {}),
  });
  const snapshot = loadSnapshot(command.snapshotPath);
  const changeSet = diffAgainstSnapshot({
    rootPath: command.repoRoot,
    snapshot,
    ignoredDirectories: config.ignoredDirectories,
  });
  const report = runAirlockScan(changeSet, config);
  return renderReportResult(report, command.format, command.failOn ?? config.failOn, !command.isColorDisabled);
}

function handleScan(command: Extract<ParsedCommand, { readonly kind: "scan" }>): CommandResult {
  const config = loadConfig({
    repoRoot: command.repoRoot,
    ...(command.configPath !== undefined ? { configPath: command.configPath } : {}),
  });
  const changeSet = collectGitChangeSet({
    repoRoot: command.repoRoot,
    baseRef: command.baseRef,
    ...(command.headRef !== undefined ? { headRef: command.headRef } : {}),
  });
  const report = runAirlockScan(changeSet, config);
  return renderReportResult(report, command.format, command.failOn ?? config.failOn, !command.isColorDisabled);
}

function handleReplay(command: Extract<ParsedCommand, { readonly kind: "replay" }>): CommandResult {
  const config = loadConfig({
    repoRoot: command.repoRoot,
    ...(command.configPath !== undefined ? { configPath: command.configPath } : {}),
  });
  const result = runBaselineTestReplay({
    repoRoot: command.repoRoot,
    baseRef: command.baseRef,
    headRef: command.headRef,
    commandArgs: command.commandArgs,
    config,
    timeoutMs: command.timeoutMs,
  });
  const stdout =
    command.format === "json"
      ? formatJsonReplay(result)
      : formatReplayResult(result, !command.isColorDisabled);
  return {
    exitCode: result.isPassed ? EXIT_CODE_PASS : EXIT_CODE_BLOCK,
    stdout,
    stderr: "",
  };
}

function renderReportResult(
  report: ScanReport,
  format: OutputFormat,
  failOn: AirlockConfig["failOn"],
  useColor: boolean,
): CommandResult {
  let stdout: string;
  if (format === "json") {
    stdout = formatJsonReport(report);
  } else if (format === "sarif") {
    stdout = formatSarifReport(report, RULE_CATALOG);
  } else {
    stdout = formatTerminalReport(report, useColor);
  }
  return {
    exitCode: getExitCodeForReport(report, failOn),
    stdout,
    stderr: "",
  };
}
