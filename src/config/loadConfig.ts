/**
 * Loads and strictly validates `.ironexit.json` policy configuration at the boundary.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import {
  DEFAULT_CONFIG_FILENAME,
  MAX_ADDED_LINES_WARNING,
  MAX_FILE_SIZE_BYTES,
  MAX_MODIFIED_FILES_WARNING,
} from "../core/constants.js";
import { ConfigValidationError } from "../core/errors.js";
import type { AirlockConfig, FailThreshold, Severity } from "../core/types.js";

export const DEFAULT_TEST_FILE_PATTERNS: readonly string[] = [
  "(^|/)__tests__/.*",
  "(^|/)tests?/.*",
  "\\.(test|spec)\\.[cm]?[jt]sx?$",
  "(^|/)test_[^/]+\\.py$",
  "_test\\.(go|py|rs)$",
  "Test\\.java$",
];

export const DEFAULT_IGNORED_DIRECTORIES: readonly string[] = [
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".venv",
  "venv",
  "__pycache__",
  "target",
];

/** Returns an immutable copy of the default Airlock configuration. */
export function createDefaultConfig(): AirlockConfig {
  return {
    failOn: "block",
    disabledRules: [],
    allowedPaths: [],
    allowedPackages: [],
    maxAddedLinesWarning: MAX_ADDED_LINES_WARNING,
    maxModifiedFilesWarning: MAX_MODIFIED_FILES_WARNING,
    maxFileSizeBytes: MAX_FILE_SIZE_BYTES,
    severityOverrides: {},
    testFilePatterns: [...DEFAULT_TEST_FILE_PATTERNS],
    ignoredDirectories: [...DEFAULT_IGNORED_DIRECTORIES],
  };
}

/**
 * Loads policy configuration from an explicit path or `<repoRoot>/.ironexit.json`.
 * Falls back to defaults when no default config file exists.
 */
export function loadConfig(options: {
  readonly repoRoot: string;
  readonly configPath?: string;
}): AirlockConfig {
  const hasExplicitPath = options.configPath !== undefined && options.configPath.length > 0;
  const resolvedPath = hasExplicitPath
    ? resolve(options.configPath as string)
    : resolve(options.repoRoot, DEFAULT_CONFIG_FILENAME);

  if (!existsSync(resolvedPath)) {
    if (hasExplicitPath) {
      throw new ConfigValidationError(`Config file not found: ${resolvedPath}`, {
        configPath: resolvedPath,
      });
    }
    return createDefaultConfig();
  }

  return parseConfigFile(resolvedPath);
}

function parseConfigFile(filePath: string): AirlockConfig {
  let rawObject: unknown;
  try {
    const rawText = readFileSync(filePath, "utf8");
    rawObject = JSON.parse(rawText);
  } catch (error) {
    throw new ConfigValidationError(
      `Failed to parse JSON config file: ${filePath}`,
      { configPath: filePath },
      error,
    );
  }
  return validateConfigObject(rawObject, filePath);
}

function validateConfigObject(raw: unknown, filePath: string): AirlockConfig {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ConfigValidationError("Config root must be a JSON object.", { configPath: filePath });
  }
  const record = raw as Readonly<Record<string, unknown>>;
  const defaults = createDefaultConfig();
  return {
    failOn: readFailThreshold(record, filePath, defaults.failOn),
    disabledRules: readStringArray(record, "disabledRules", filePath, defaults.disabledRules),
    allowedPaths: readStringArray(record, "allowedPaths", filePath, defaults.allowedPaths),
    allowedPackages: readStringArray(record, "allowedPackages", filePath, defaults.allowedPackages),
    maxAddedLinesWarning: readPositiveInteger(
      record,
      "maxAddedLinesWarning",
      filePath,
      defaults.maxAddedLinesWarning,
    ),
    maxModifiedFilesWarning: readPositiveInteger(
      record,
      "maxModifiedFilesWarning",
      filePath,
      defaults.maxModifiedFilesWarning,
    ),
    maxFileSizeBytes: readPositiveInteger(
      record,
      "maxFileSizeBytes",
      filePath,
      defaults.maxFileSizeBytes,
    ),
    severityOverrides: readSeverityOverrides(record, filePath),
    testFilePatterns: readStringArray(
      record,
      "testFilePatterns",
      filePath,
      defaults.testFilePatterns,
    ),
    ignoredDirectories: readStringArray(
      record,
      "ignoredDirectories",
      filePath,
      defaults.ignoredDirectories,
    ),
  };
}

function readFailThreshold(
  record: Readonly<Record<string, unknown>>,
  filePath: string,
  fallback: FailThreshold,
): FailThreshold {
  const value = record["failOn"];
  if (value === undefined) {
    return fallback;
  }
  if (value === "block" || value === "warn") {
    return value;
  }
  throw new ConfigValidationError(`"failOn" must be "block" or "warn".`, {
    configPath: filePath,
    value,
  });
}

function readStringArray(
  record: Readonly<Record<string, unknown>>,
  fieldName: string,
  filePath: string,
  fallback: readonly string[],
): readonly string[] {
  const value = record[fieldName];
  if (value === undefined) {
    return [...fallback];
  }
  if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
    throw new ConfigValidationError(`"${fieldName}" must be an array of strings.`, {
      configPath: filePath,
    });
  }
  return [...(value as string[])];
}

function readPositiveInteger(
  record: Readonly<Record<string, unknown>>,
  fieldName: string,
  filePath: string,
  fallback: number,
): number {
  const value = record[fieldName];
  if (value === undefined) {
    return fallback;
  }
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new ConfigValidationError(`"${fieldName}" must be a positive integer.`, {
      configPath: filePath,
      value,
    });
  }
  return value;
}

function readSeverityOverrides(
  record: Readonly<Record<string, unknown>>,
  filePath: string,
): Readonly<Record<string, Severity>> {
  const raw = record["severityOverrides"];
  if (raw === undefined) {
    return {};
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new ConfigValidationError(`"severityOverrides" must be a JSON object.`, {
      configPath: filePath,
    });
  }
  const overrides: Record<string, Severity> = {};
  for (const [ruleId, severity] of Object.entries(raw as Record<string, unknown>)) {
    if (severity !== "BLOCK" && severity !== "WARN") {
      throw new ConfigValidationError(
        `Invalid severity override for "${ruleId}": expected "BLOCK" or "WARN".`,
        { configPath: filePath, ruleId, severity },
      );
    }
    overrides[ruleId] = severity;
  }
  return overrides;
}
