/**
 * Runtime airlock wrapper combining OS isolation, circuit breakers, and post-run exit scan.
 */

import { spawn } from "node:child_process";
import { lstatSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";

import { RuntimeExecutionError } from "../core/errors.js";
import { isIgnoredDirectory } from "../core/paths.js";
import type {
  AirlockConfig,
  RuntimeAbortReason,
  RuntimeRunResult,
  SandboxBackendKind,
} from "../core/types.js";
import { buildScrubbedEnv } from "../replay/baselineReplay.js";
import { runAirlockScan } from "../scan/runAirlockScan.js";
import { createWorkspaceSnapshot, diffAgainstSnapshot } from "../scanners/snapshotScanner.js";
import { createLoopDetector } from "./loopDetector.js";
import { buildSandboxCommand } from "./sandboxBackend.js";

const DEFAULT_TIMEOUT_MS = 300_000;
const DEFAULT_MAX_GROWTH_MB = 250;
const DEFAULT_LOOP_THRESHOLD = 25;
const WATCHDOG_INTERVAL_MS = 100;
const BYTES_PER_MB = 1024 * 1024;

/** Configuration options for running a command under `ironexit run`. */
export interface RuntimeRunOptions {
  readonly repoRoot: string;
  readonly commandArgs: readonly string[];
  readonly config: AirlockConfig;
  readonly timeoutMs?: number;
  readonly maxGrowthMb?: number;
  readonly maxRepeatedLines?: number;
  readonly allowEnvKeys?: readonly string[];
  readonly allowNetwork?: boolean;
  readonly preferredBackend?: SandboxBackendKind;
  readonly onStdout?: (chunk: string) => void;
  readonly onStderr?: (chunk: string) => void;
}

/** Builds a scrubbed environment while preserving explicitly allowlisted variable names. */
export function buildRuntimeEnv(
  sourceEnv: NodeJS.ProcessEnv,
  allowEnvKeys: readonly string[],
): NodeJS.ProcessEnv {
  const scrubbed = buildScrubbedEnv(sourceEnv);
  for (const key of allowEnvKeys) {
    const value = sourceEnv[key];
    if (value !== undefined) {
      scrubbed[key] = value;
    }
  }
  return scrubbed;
}

/** Calculates total file bytes under `rootPath`, skipping ignored directories. */
export function measureWorkspaceBytes(
  rootPath: string,
  ignoredDirectories: readonly string[],
): number {
  let totalBytes = 0;
  try {
    for (const entryName of readdirSync(rootPath)) {
      const fullPath = join(rootPath, entryName);
      const stat = lstatSync(fullPath);
      if (stat.isDirectory()) {
        if (!isIgnoredDirectory(entryName, ignoredDirectories)) {
          totalBytes += measureWorkspaceBytes(fullPath, ignoredDirectories);
        }
      } else if (stat.isFile()) {
        totalBytes += stat.size;
      }
    }
  } catch {
    return totalBytes;
  }
  return totalBytes;
}

/** Executes a command under circuit breakers and runs the Exit Airlock scan automatically. */
export async function runInAirlock(options: RuntimeRunOptions): Promise<RuntimeRunResult> {
  if (options.commandArgs.length === 0 || (options.commandArgs[0] ?? "").trim().length === 0) {
    throw new RuntimeExecutionError("airlock run requires a command after \"--\".");
  }
  const absRepo = resolve(options.repoRoot);
  const preSnapshot = createWorkspaceSnapshot({
    rootPath: absRepo,
    ignoredDirectories: options.config.ignoredDirectories,
  });
  const initialBytes = measureWorkspaceBytes(absRepo, options.config.ignoredDirectories);
  const spawnSpec = buildSandboxCommand({
    repoRoot: absRepo,
    commandArgs: options.commandArgs,
    ...(options.preferredBackend !== undefined ? { preferredBackend: options.preferredBackend } : {}),
    allowNetwork: options.allowNetwork ?? true,
  });
  const startedAt = Date.now();
  const execution = await spawnMonitoredProcess({
    absRepo,
    executable: spawnSpec.executable,
    args: spawnSpec.args,
    env: buildRuntimeEnv(process.env, options.allowEnvKeys ?? []),
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
    maxGrowthBytes: (options.maxGrowthMb ?? DEFAULT_MAX_GROWTH_MB) * BYTES_PER_MB,
    initialBytes,
    ignoredDirectories: options.config.ignoredDirectories,
    loopThreshold: options.maxRepeatedLines ?? DEFAULT_LOOP_THRESHOLD,
    ...(options.onStdout !== undefined ? { onStdout: options.onStdout } : {}),
    ...(options.onStderr !== undefined ? { onStderr: options.onStderr } : {}),
  });
  const finalBytes = measureWorkspaceBytes(absRepo, options.config.ignoredDirectories);
  const changeSet = diffAgainstSnapshot({
    rootPath: absRepo,
    snapshot: preSnapshot,
    ignoredDirectories: options.config.ignoredDirectories,
  });
  const scanReport = runAirlockScan(changeSet, options.config);

  return {
    backend: spawnSpec.backend,
    isolationNote: spawnSpec.isolationNote,
    commandExitCode: execution.exitCode,
    abortReason: execution.abortReason,
    durationMs: Date.now() - startedAt,
    workspaceGrowthBytes: Math.max(0, finalBytes - initialBytes),
    scanReport,
  };
}

interface MonitorParams {
  readonly absRepo: string;
  readonly executable: string;
  readonly args: readonly string[];
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly maxGrowthBytes: number;
  readonly initialBytes: number;
  readonly ignoredDirectories: readonly string[];
  readonly loopThreshold: number;
  readonly onStdout?: (chunk: string) => void;
  readonly onStderr?: (chunk: string) => void;
}

function spawnMonitoredProcess(
  params: MonitorParams,
): Promise<{ readonly exitCode: number; readonly abortReason: RuntimeAbortReason }> {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(params.executable, [...params.args], {
      cwd: params.absRepo,
      env: params.env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const loopDetector = createLoopDetector(params.loopThreshold);
    let abortReason: RuntimeAbortReason = "none";
    let isSettled = false;

    const triggerAbort = (reason: RuntimeAbortReason): void => {
      if (abortReason !== "none" || isSettled) {
        return;
      }
      abortReason = reason;
      child.kill("SIGKILL");
    };

    const timeoutTimer = setTimeout(() => triggerAbort("timeout"), params.timeoutMs);
    const diskTimer = setInterval(() => {
      const currentBytes = measureWorkspaceBytes(params.absRepo, params.ignoredDirectories);
      if (currentBytes - params.initialBytes > params.maxGrowthBytes) {
        triggerAbort("disk-limit");
      }
    }, WATCHDOG_INTERVAL_MS);

    const cleanupTimers = (): void => {
      clearTimeout(timeoutTimer);
      clearInterval(diskTimer);
    };

    const handleOutput = (data: Buffer, forward?: (text: string) => void): void => {
      const text = data.toString("utf8");
      if (forward !== undefined) {
        forward(text);
      }
      if (loopDetector.inspectChunk(text)) {
        triggerAbort("loop-detected");
      }
    };

    child.stdout.on("data", (chunk: Buffer) => handleOutput(chunk, params.onStdout));
    child.stderr.on("data", (chunk: Buffer) => handleOutput(chunk, params.onStderr));
    child.on("error", (error) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      cleanupTimers();
      rejectPromise(
        new RuntimeExecutionError(
          `Failed to spawn "${params.executable}": ${error.message}`,
          { executable: params.executable },
          error,
        ),
      );
    });
    child.on("close", (code) => {
      if (isSettled) {
        return;
      }
      isSettled = true;
      cleanupTimers();
      resolvePromise({ exitCode: code ?? 1, abortReason });
    });
  });
}
