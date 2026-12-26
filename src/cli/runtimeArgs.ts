/**
 * Argument parsers for the v0.2 runtime commands (`run`, `proxy`, `doctor`).
 */

import { InvalidArgumentError } from "../core/errors.js";
import type { OutputFormat, SandboxBackendKind } from "../core/types.js";

/** Discriminated command union for v0.2 runtime and diagnostics commands. */
export type RuntimeParsedCommand =
  | {
      readonly kind: "run";
      readonly repoRoot: string;
      readonly configPath?: string;
      readonly timeoutMs: number;
      readonly maxGrowthMb: number;
      readonly maxRepeatedLines: number;
      readonly allowEnvKeys: readonly string[];
      readonly allowNetwork: boolean;
      readonly preferredBackend?: SandboxBackendKind;
      readonly commandArgs: readonly string[];
      readonly format: "terminal" | "json";
      readonly isColorDisabled: boolean;
    }
  | {
      readonly kind: "proxy";
      readonly upstreamUrl: string;
      readonly port: number;
      readonly host: string;
      readonly maxUsd: number;
      readonly maxRequests: number;
      readonly maxRepeatedRequests: number;
      readonly inputPerMillionUsd: number;
      readonly outputPerMillionUsd: number;
    }
  | {
      readonly kind: "doctor";
      readonly repoRoot: string;
      readonly configPath?: string;
      readonly format: "terminal" | "json";
      readonly isColorDisabled: boolean;
    };

/** Builds a validated `run`, `proxy`, or `doctor` command from parsed flags. */
export function buildRuntimeCommand(options: {
  readonly command: "run" | "proxy" | "doctor";
  readonly values: Readonly<Record<string, string>>;
  readonly booleans: ReadonlySet<string>;
  readonly trailingArgs: readonly string[];
  readonly format: OutputFormat;
  readonly isColorDisabled: boolean;
}): RuntimeParsedCommand {
  const repoRoot = options.values["repo"] ?? ".";
  const configPath = options.values["config"];

  if (options.command === "doctor") {
    return {
      kind: "doctor",
      repoRoot,
      ...(configPath !== undefined ? { configPath } : {}),
      format: options.format === "json" ? "json" : "terminal",
      isColorDisabled: options.isColorDisabled,
    };
  }
  if (options.command === "run") {
    if (options.trailingArgs.length === 0) {
      throw new InvalidArgumentError('run requires a command after "--" (for example: ironexit run -- claude).');
    }
    const allowEnvRaw = options.values["allow-env"];
    const backendRaw = options.values["backend"];
    return {
      kind: "run",
      repoRoot,
      ...(configPath !== undefined ? { configPath } : {}),
      timeoutMs: readPositiveInt(options.values["timeout"], 300_000, "timeout"),
      maxGrowthMb: readPositiveInt(options.values["max-growth-mb"], 250, "max-growth-mb"),
      maxRepeatedLines: readPositiveInt(options.values["max-repeated-lines"], 25, "max-repeated-lines"),
      allowEnvKeys: allowEnvRaw ? allowEnvRaw.split(",").map((s) => s.trim()).filter((s) => s.length > 0) : [],
      allowNetwork: !options.booleans.has("no-network"),
      ...(backendRaw !== undefined ? { preferredBackend: readBackendKind(backendRaw) } : {}),
      commandArgs: options.trailingArgs,
      format: options.format === "json" ? "json" : "terminal",
      isColorDisabled: options.isColorDisabled,
    };
  }
  return {
    kind: "proxy",
    upstreamUrl: options.values["upstream"] ?? "https://api.anthropic.com",
    port: readPort(options.values["port"], 8787),
    host: options.values["host"] ?? "127.0.0.1",
    maxUsd: readPositiveNumber(options.values["max-usd"], 10, "max-usd"),
    maxRequests: readPositiveInt(options.values["max-requests"], 250, "max-requests"),
    maxRepeatedRequests: readPositiveInt(options.values["max-repeated-requests"], 5, "max-repeated-requests"),
    inputPerMillionUsd: readNonNegativeNumber(options.values["input-rate"], 4, "input-rate"),
    outputPerMillionUsd: readNonNegativeNumber(options.values["output-rate"], 20, "output-rate"),
  };
}

function readBackendKind(raw: string): SandboxBackendKind {
  if (raw === "bubblewrap" || raw === "seatbelt" || raw === "scrubbed-env") {
    return raw;
  }
  throw new InvalidArgumentError(
    `Invalid --backend "${raw}". Expected bubblewrap, seatbelt, or scrubbed-env.`,
  );
}

function readPositiveInt(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new InvalidArgumentError(`Flag "--${name}" must be a positive integer.`);
  }
  return parsed;
}

function readPort(raw: string | undefined, fallback: number): number {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65_535) {
    throw new InvalidArgumentError('Flag "--port" must be an integer between 0 and 65535.');
  }
  return parsed;
}

function readPositiveNumber(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new InvalidArgumentError(`Flag "--${name}" must be a positive number.`);
  }
  return parsed;
}

function readNonNegativeNumber(raw: string | undefined, fallback: number, name: string): number {
  if (raw === undefined) {
    return fallback;
  }
  const parsed = Number.parseFloat(raw);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new InvalidArgumentError(`Flag "--${name}" must be a non-negative number.`);
  }
  return parsed;
}
