/**
 * Strict, zero-dependency CLI argument parser for IronExit commands.
 */

import { DEFAULT_REPLAY_TIMEOUT_MS, DEFAULT_SNAPSHOT_FILENAME } from "../core/constants.js";
import { InvalidArgumentError } from "../core/errors.js";
import type { FailThreshold, OutputFormat } from "../core/types.js";
import { buildRuntimeCommand, type RuntimeParsedCommand } from "./runtimeArgs.js";

/** Parsed command payload emitted by `parseCliArgs`. */
export type ParsedCommand =
  | RuntimeParsedCommand
  | { readonly kind: "help" }
  | { readonly kind: "version" }
  | {
      readonly kind: "scan";
      readonly repoRoot: string;
      readonly baseRef: string;
      readonly headRef?: string;
      readonly format: OutputFormat;
      readonly failOn?: FailThreshold;
      readonly configPath?: string;
      readonly isColorDisabled: boolean;
    }
  | {
      readonly kind: "snapshot";
      readonly repoRoot: string;
      readonly outputPath: string;
      readonly configPath?: string;
    }
  | {
      readonly kind: "verify";
      readonly repoRoot: string;
      readonly snapshotPath: string;
      readonly format: OutputFormat;
      readonly failOn?: FailThreshold;
      readonly configPath?: string;
      readonly isColorDisabled: boolean;
    }
  | {
      readonly kind: "replay";
      readonly repoRoot: string;
      readonly baseRef: string;
      readonly headRef: string;
      readonly timeoutMs: number;
      readonly configPath?: string;
      readonly commandArgs: readonly string[];
      readonly format: "terminal" | "json";
      readonly isColorDisabled: boolean;
    }
  | {
      readonly kind: "init";
      readonly repoRoot: string;
      readonly isForce: boolean;
    }
  | {
      readonly kind: "rules";
      readonly format: "terminal" | "json";
      readonly isColorDisabled: boolean;
    };

/** Parses `process.argv.slice(2)` into a validated discriminated union command. */
export function parseCliArgs(rawArgs: readonly string[]): ParsedCommand {
  const separatorIndex = rawArgs.indexOf("--");
  const optionTokens = separatorIndex === -1 ? rawArgs : rawArgs.slice(0, separatorIndex);
  const trailingArgs = separatorIndex === -1 ? [] : rawArgs.slice(separatorIndex + 1);

  const firstToken = optionTokens[0];
  if (firstToken === undefined || firstToken === "--help" || firstToken === "-h" || firstToken === "help") {
    return { kind: "help" };
  }
  if (firstToken === "--version" || firstToken === "-v" || firstToken === "version") {
    return { kind: "version" };
  }

  const command = firstToken;
  const parsedFlags = readFlags(optionTokens.slice(1));
  if (parsedFlags.booleans.has("help") || parsedFlags.booleans.has("h")) {
    return { kind: "help" };
  }

  return buildCommand(command, parsedFlags, trailingArgs);
}

interface ParsedFlags {
  readonly values: Readonly<Record<string, string>>;
  readonly booleans: ReadonlySet<string>;
}

const BOOLEAN_FLAGS = new Set<string>(["no-color", "no-network", "force", "help", "h"]);

function readFlags(tokens: readonly string[]): ParsedFlags {
  const values: Record<string, string> = {};
  const booleans = new Set<string>();
  let index = 0;

  while (index < tokens.length) {
    const token = tokens[index] ?? "";
    if (!token.startsWith("--") && token !== "-h") {
      throw new InvalidArgumentError(`Unexpected argument: "${token}".`);
    }
    const key = token === "-h" ? "h" : token.slice(2);
    if (BOOLEAN_FLAGS.has(key)) {
      booleans.add(key);
      index += 1;
      continue;
    }
    const nextValue = tokens[index + 1];
    if (nextValue === undefined || nextValue.startsWith("--")) {
      throw new InvalidArgumentError(`Flag "--${key}" requires a value.`);
    }
    values[key] = nextValue;
    index += 2;
  }
  return { values, booleans };
}

function buildCommand(
  command: string,
  flags: ParsedFlags,
  trailingArgs: readonly string[],
): ParsedCommand {
  const repoRoot = flags.values["repo"] ?? ".";
  const configPath = flags.values["config"];
  const isColorDisabled = flags.booleans.has("no-color") || process.env["NO_COLOR"] !== undefined;

  switch (command) {
    case "scan":
      return {
        kind: "scan",
        repoRoot,
        baseRef: flags.values["base"] ?? "HEAD",
        ...(flags.values["head"] !== undefined ? { headRef: flags.values["head"] } : {}),
        format: readOutputFormat(flags.values["format"]),
        ...(flags.values["fail-on"] !== undefined ? { failOn: readFailOn(flags.values["fail-on"]) } : {}),
        ...(configPath !== undefined ? { configPath } : {}),
        isColorDisabled,
      };
    case "snapshot":
      return {
        kind: "snapshot",
        repoRoot,
        outputPath: flags.values["out"] ?? DEFAULT_SNAPSHOT_FILENAME,
        ...(configPath !== undefined ? { configPath } : {}),
      };
    case "verify":
      return {
        kind: "verify",
        repoRoot,
        snapshotPath: flags.values["snapshot"] ?? DEFAULT_SNAPSHOT_FILENAME,
        format: readOutputFormat(flags.values["format"]),
        ...(flags.values["fail-on"] !== undefined ? { failOn: readFailOn(flags.values["fail-on"]) } : {}),
        ...(configPath !== undefined ? { configPath } : {}),
        isColorDisabled,
      };
    case "replay": {
      if (trailingArgs.length === 0) {
        throw new InvalidArgumentError(
          'replay requires a test command after "--" (for example: ironexit replay -- npm test).',
        );
      }
      const timeoutMs = flags.values["timeout"]
        ? Number.parseInt(flags.values["timeout"], 10)
        : DEFAULT_REPLAY_TIMEOUT_MS;
      if (!Number.isInteger(timeoutMs) || timeoutMs <= 0) {
        throw new InvalidArgumentError('Flag "--timeout" must be a positive integer in milliseconds.');
      }
      const format = readOutputFormat(flags.values["format"]);
      return {
        kind: "replay",
        repoRoot,
        baseRef: flags.values["base"] ?? "main",
        headRef: flags.values["head"] ?? "HEAD",
        timeoutMs,
        ...(configPath !== undefined ? { configPath } : {}),
        commandArgs: trailingArgs,
        format: format === "json" ? "json" : "terminal",
        isColorDisabled,
      };
    }
    case "init":
      return { kind: "init", repoRoot, isForce: flags.booleans.has("force") };
    case "rules": {
      const format = readOutputFormat(flags.values["format"]);
      return { kind: "rules", format: format === "json" ? "json" : "terminal", isColorDisabled };
    }
    case "run":
    case "proxy":
    case "doctor":
      return buildRuntimeCommand({
        command,
        values: flags.values,
        booleans: flags.booleans,
        trailingArgs,
        format: readOutputFormat(flags.values["format"]),
        isColorDisabled,
      });
    default:
      throw new InvalidArgumentError(`Unknown command "${command}". Run "ironexit --help" for usage.`);
  }
}

function readOutputFormat(raw: string | undefined): OutputFormat {
  if (raw === undefined || raw === "terminal") {
    return "terminal";
  }
  if (raw === "json" || raw === "sarif") {
    return raw;
  }
  throw new InvalidArgumentError(`Invalid --format "${raw}". Expected terminal, json, or sarif.`);
}

function readFailOn(raw: string): FailThreshold {
  if (raw === "block" || raw === "warn") {
    return raw;
  }
  throw new InvalidArgumentError(`Invalid --fail-on "${raw}". Expected block or warn.`);
}
