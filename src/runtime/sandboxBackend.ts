/**
 * Detects OS-level sandbox backends (bubblewrap / Seatbelt) and constructs safe spawn args.
 */

import { execFileSync } from "node:child_process";
import { resolve } from "node:path";

import type { SandboxBackendKind } from "../core/types.js";

/** Detected sandbox and toolchain capabilities for the current host machine. */
export interface RuntimeCapabilities {
  readonly platform: NodeJS.Platform;
  readonly nodeVersion: string;
  readonly hasGit: boolean;
  readonly hasBubblewrap: boolean;
  readonly hasSeatbelt: boolean;
  readonly recommendedBackend: SandboxBackendKind;
}

/** Wrapped executable and argument array produced by `buildSandboxCommand`. */
export interface SandboxSpawnSpec {
  readonly backend: SandboxBackendKind;
  readonly executable: string;
  readonly args: readonly string[];
  readonly isolationNote: string;
}

/** Probes the host for git, bubblewrap (`bwrap`), and macOS Seatbelt (`sandbox-exec`). */
export function detectRuntimeCapabilities(): RuntimeCapabilities {
  const hasGit = isExecutableAvailable("git", ["--version"]);
  const hasBubblewrap =
    process.platform === "linux" && isExecutableAvailable("bwrap", ["--version"]);
  const hasSeatbelt =
    process.platform === "darwin" && isExecutableAvailable("sandbox-exec", ["-n", "no-network", "true"]);
  const recommendedBackend: SandboxBackendKind = hasBubblewrap
    ? "bubblewrap"
    : hasSeatbelt
      ? "seatbelt"
      : "scrubbed-env";

  return {
    platform: process.platform,
    nodeVersion: process.version,
    hasGit,
    hasBubblewrap,
    hasSeatbelt,
    recommendedBackend,
  };
}

/** Wraps a target command using the strongest available (or requested) OS backend. */
export function buildSandboxCommand(options: {
  readonly repoRoot: string;
  readonly commandArgs: readonly string[];
  readonly preferredBackend?: SandboxBackendKind;
  readonly allowNetwork: boolean;
  readonly capabilities?: RuntimeCapabilities;
}): SandboxSpawnSpec {
  const caps = options.capabilities ?? detectRuntimeCapabilities();
  const chosen = resolveBackend(options.preferredBackend, caps);
  const absRepo = resolve(options.repoRoot);
  const [rawExec, ...restArgs] = options.commandArgs as [string, ...string[]];
  const resolvedExec = resolveWindowsCmdShim(rawExec);

  if (chosen === "bubblewrap") {
    return buildBubblewrapSpec(absRepo, [resolvedExec, ...restArgs], options.allowNetwork);
  }
  if (chosen === "seatbelt") {
    return buildSeatbeltSpec(absRepo, [resolvedExec, ...restArgs], options.allowNetwork);
  }
  return {
    backend: "scrubbed-env",
    executable: resolvedExec,
    args: restArgs,
    isolationNote:
      "OS sandbox binary unavailable on this platform; running with scrubbed env, circuit breakers, and post-run Exit Airlock.",
  };
}

function resolveBackend(
  preferred: SandboxBackendKind | undefined,
  caps: RuntimeCapabilities,
): SandboxBackendKind {
  if (preferred === "bubblewrap" && caps.hasBubblewrap) {
    return "bubblewrap";
  }
  if (preferred === "seatbelt" && caps.hasSeatbelt) {
    return "seatbelt";
  }
  if (preferred === "scrubbed-env") {
    return "scrubbed-env";
  }
  return caps.recommendedBackend;
}

function buildBubblewrapSpec(
  repoRoot: string,
  commandArgs: readonly string[],
  allowNetwork: boolean,
): SandboxSpawnSpec {
  const args: string[] = [
    "--ro-bind", "/", "/",
    "--dev", "/dev",
    "--proc", "/proc",
    "--tmpfs", "/tmp",
    "--bind", repoRoot, repoRoot,
    "--chdir", repoRoot,
    "--unshare-pid",
    "--die-with-parent",
    ...(allowNetwork ? [] : ["--unshare-net"]),
    "--",
    ...commandArgs,
  ];
  return {
    backend: "bubblewrap",
    executable: "bwrap",
    args,
    isolationNote: allowNetwork
      ? "Linux bubblewrap active (read-only root, writable repo, network allowed)."
      : "Linux bubblewrap active (read-only root, writable repo, network disabled).",
  };
}

function buildSeatbeltSpec(
  repoRoot: string,
  commandArgs: readonly string[],
  allowNetwork: boolean,
): SandboxSpawnSpec {
  const escapedRepo = repoRoot.replaceAll('"', '\\"');
  const networkClause = allowNetwork ? "(allow network*)" : "(deny network*)";
  const profile = [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* (subpath "${escapedRepo}") (subpath "/tmp") (subpath "/private/tmp"))`,
    networkClause,
  ].join(" ");
  return {
    backend: "seatbelt",
    executable: "sandbox-exec",
    args: ["-p", profile, ...commandArgs],
    isolationNote: allowNetwork
      ? "macOS Seatbelt active (writes scoped to repo/tmp, network allowed)."
      : "macOS Seatbelt active (writes scoped to repo/tmp, network disabled).",
  };
}

function resolveWindowsCmdShim(executable: string): string {
  if (process.platform === "win32" && (executable === "npm" || executable === "npx")) {
    return `${executable}.cmd`;
  }
  return executable;
}

function isExecutableAvailable(executable: string, args: readonly string[]): boolean {
  try {
    execFileSync(executable, [...args], {
      stdio: "ignore",
      timeout: 3_000,
      windowsHide: true,
    });
    return true;
  } catch {
    return false;
  }
}
