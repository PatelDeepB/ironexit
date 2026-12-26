/**
 * Safe wrapper around `git` using argument arrays to prevent command injection.
 */

import { execFileSync } from "node:child_process";

import { GIT_TIMEOUT_MS, MAX_GIT_BUFFER_BYTES } from "../core/constants.js";
import { GitExecutionError } from "../core/errors.js";

/** Executes a git command without invoking a shell and returns UTF-8 stdout. */
export function runGitCommand(options: {
  readonly repoRoot: string;
  readonly args: readonly string[];
  readonly allowFailure?: boolean;
}): { readonly stdout: string; readonly exitCode: number } {
  try {
    const stdout = execFileSync("git", [...options.args], {
      cwd: options.repoRoot,
      encoding: "utf8",
      maxBuffer: MAX_GIT_BUFFER_BYTES,
      timeout: GIT_TIMEOUT_MS,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    return { stdout, exitCode: 0 };
  } catch (error) {
    const exitCode = extractExitCode(error);
    if (options.allowFailure === true) {
      return { stdout: extractStdout(error), exitCode };
    }
    const stderr = extractStderr(error);
    throw new GitExecutionError(
      `git ${options.args.join(" ")} failed (exit ${exitCode}): ${stderr || "unknown error"}`,
      { repoRoot: options.repoRoot, args: options.args, exitCode },
      error,
    );
  }
}

/** Resolves the top-level directory of the git repository containing `repoRoot`. */
export function resolveGitTopLevel(repoRoot: string): string {
  const result = runGitCommand({
    repoRoot,
    args: ["rev-parse", "--show-toplevel"],
  });
  return result.stdout.trim();
}

/** Reads the UTF-8 content of a file at a specific git ref, or undefined if absent. */
export function readFileAtGitRef(options: {
  readonly repoRoot: string;
  readonly ref: string;
  readonly filePath: string;
}): string | undefined {
  const result = runGitCommand({
    repoRoot: options.repoRoot,
    args: ["show", `${options.ref}:${options.filePath}`],
    allowFailure: true,
  });
  if (result.exitCode !== 0) {
    return undefined;
  }
  return result.stdout;
}

/** Checks whether a git ref (commit, branch, tag) resolves cleanly in the repo. */
export function doesGitRefExist(repoRoot: string, ref: string): boolean {
  const result = runGitCommand({
    repoRoot,
    args: ["rev-parse", "--verify", "--quiet", ref],
    allowFailure: true,
  });
  return result.exitCode === 0;
}

/** Returns true if `filePath` is tracked as a binary object in `git diff --numstat`. */
export function isBinaryDiffEntry(numstatOutput: string): boolean {
  return numstatOutput.trimStart().startsWith("-\t-\t");
}

function extractExitCode(error: unknown): number {
  if (typeof error === "object" && error !== null && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") {
      return status;
    }
  }
  return 1;
}

function extractStdout(error: unknown): string {
  if (typeof error === "object" && error !== null && "stdout" in error) {
    const stdout = (error as { stdout?: unknown }).stdout;
    if (typeof stdout === "string") {
      return stdout;
    }
  }
  return "";
}

function extractStderr(error: unknown): string {
  if (typeof error === "object" && error !== null && "stderr" in error) {
    const stderr = (error as { stderr?: unknown }).stderr;
    if (typeof stderr === "string") {
      return stderr.trim();
    }
  }
  if (error instanceof Error) {
    return error.message;
  }
  return "";
}
