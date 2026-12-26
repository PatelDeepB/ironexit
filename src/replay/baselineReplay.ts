/**
 * Cross-commit baseline test replay: runs unmodified base tests against head source code.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { DEFAULT_REPLAY_TIMEOUT_MS, MAX_GIT_BUFFER_BYTES } from "../core/constants.js";
import { ReplayExecutionError } from "../core/errors.js";
import { normalizeRelativePath } from "../core/paths.js";
import type { AirlockConfig, BaselineReplayResult } from "../core/types.js";
import { isTestFilePath } from "../rules/rewardHackingRules.js";
import { readFileAtGitRef, resolveGitTopLevel, runGitCommand } from "../scanners/gitRunner.js";

const SECRET_ENV_NAME_PATTERN = /(TOKEN|SECRET|KEY|PASSWORD|PASSWD|CREDENTIAL|AUTH|COOKIE)/i;
const OUTPUT_TAIL_MAX_CHARS = 2_000;

/**
 * Materializes `headRef` into an isolated temp directory, overwrites test files
 * with their unmodified versions from `baseRef`, and executes `commandArgs` safely.
 */
export function runBaselineTestReplay(options: {
  readonly repoRoot: string;
  readonly baseRef: string;
  readonly headRef: string;
  readonly commandArgs: readonly string[];
  readonly config: AirlockConfig;
  readonly timeoutMs?: number;
}): BaselineReplayResult {
  if (options.commandArgs.length === 0 || (options.commandArgs[0] ?? "").trim().length === 0) {
    throw new ReplayExecutionError("Replay command must contain an executable name.");
  }
  const gitRoot = resolveGitTopLevel(options.repoRoot);
  const sandboxDir = mkdtempSync(join(tmpdir(), "ironexit-replay-"));
  const startedAt = Date.now();
  try {
    extractRefToDirectory(gitRoot, options.headRef, sandboxDir);
    const restoredFiles = restoreBaseTestFiles({
      gitRoot,
      baseRef: options.baseRef,
      sandboxDir,
      testFilePatterns: options.config.testFilePatterns,
    });
    const execution = executeCommandScrubbed({
      cwd: sandboxDir,
      commandArgs: options.commandArgs,
      timeoutMs: options.timeoutMs ?? DEFAULT_REPLAY_TIMEOUT_MS,
    });
    return {
      isPassed: execution.exitCode === 0 && !execution.isTimedOut,
      baseRef: options.baseRef,
      headRef: options.headRef,
      testFilesRestored: restoredFiles,
      exitCode: execution.exitCode,
      isTimedOut: execution.isTimedOut,
      durationMs: Date.now() - startedAt,
      outputTail: execution.output.slice(-OUTPUT_TAIL_MAX_CHARS),
    };
  } finally {
    rmSync(sandboxDir, { recursive: true, force: true });
  }
}

/** Builds a copy of `process.env` with secret-like variables removed for safer replay. */
export function buildScrubbedEnv(sourceEnv: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const sanitized: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(sourceEnv)) {
    if (value !== undefined && !SECRET_ENV_NAME_PATTERN.test(key)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

function extractRefToDirectory(gitRoot: string, headRef: string, destination: string): void {
  const fileList = runGitCommand({
    repoRoot: gitRoot,
    args: ["ls-tree", "-r", "--name-only", headRef],
  }).stdout;
  for (const rawPath of fileList.split(/\r?\n/)) {
    if (rawPath.trim().length === 0) {
      continue;
    }
    const relativePath = normalizeRelativePath(rawPath);
    const content = readFileAtGitRef({ repoRoot: gitRoot, ref: headRef, filePath: relativePath });
    if (content === undefined) {
      continue;
    }
    const targetPath = join(destination, relativePath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, content, "utf8");
  }
}

function restoreBaseTestFiles(options: {
  readonly gitRoot: string;
  readonly baseRef: string;
  readonly sandboxDir: string;
  readonly testFilePatterns: readonly string[];
}): readonly string[] {
  const baseFilesOutput = runGitCommand({
    repoRoot: options.gitRoot,
    args: ["ls-tree", "-r", "--name-only", options.baseRef],
  }).stdout;
  const restored: string[] = [];
  for (const rawPath of baseFilesOutput.split(/\r?\n/)) {
    if (rawPath.trim().length === 0) {
      continue;
    }
    const relativePath = normalizeRelativePath(rawPath);
    if (!isTestFilePath(relativePath, options.testFilePatterns)) {
      continue;
    }
    const baseContent = readFileAtGitRef({
      repoRoot: options.gitRoot,
      ref: options.baseRef,
      filePath: relativePath,
    });
    if (baseContent === undefined) {
      continue;
    }
    const targetPath = join(options.sandboxDir, relativePath);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, baseContent, "utf8");
    restored.push(relativePath);
  }
  return restored;
}

function executeCommandScrubbed(options: {
  readonly cwd: string;
  readonly commandArgs: readonly string[];
  readonly timeoutMs: number;
}): { readonly exitCode: number; readonly isTimedOut: boolean; readonly output: string } {
  const [executable, ...args] = options.commandArgs as [string, ...string[]];
  const resolvedExecutable =
    process.platform === "win32" && (executable === "npm" || executable === "npx")
      ? `${executable}.cmd`
      : executable;
  try {
    const stdout = execFileSync(resolvedExecutable, args, {
      cwd: options.cwd,
      env: buildScrubbedEnv(process.env),
      encoding: "utf8",
      timeout: options.timeoutMs,
      maxBuffer: MAX_GIT_BUFFER_BYTES,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    return { exitCode: 0, isTimedOut: false, output: stdout };
  } catch (error) {
    const errRecord = error as {
      status?: unknown;
      killed?: unknown;
      code?: unknown;
      stdout?: unknown;
      stderr?: unknown;
      message?: unknown;
    };
    const isTimedOut = errRecord.killed === true || errRecord.code === "ETIMEDOUT";
    const exitCode = typeof errRecord.status === "number" ? errRecord.status : 1;
    const combinedOutput = [
      typeof errRecord.stdout === "string" ? errRecord.stdout : "",
      typeof errRecord.stderr === "string" ? errRecord.stderr : "",
      typeof errRecord.message === "string" ? errRecord.message : "",
    ]
      .filter((part) => part.length > 0)
      .join("\n");
    return { exitCode, isTimedOut, output: combinedOutput };
  }
}
