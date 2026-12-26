/**
 * Unit tests for `.ironexit.json` boundary validation and defaults.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createDefaultConfig, loadConfig } from "../src/config/loadConfig.js";
import { ConfigValidationError } from "../src/core/errors.js";

function withTempDir(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "ironexit-config-test-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

describe("loadConfig", () => {
  it("should return default config when no .ironexit.json exists", () => {
    withTempDir((directory) => {
      const config = loadConfig({ repoRoot: directory });

      assert.deepEqual(config, createDefaultConfig());
    });
  });

  it("should merge valid overrides from .ironexit.json", () => {
    withTempDir((directory) => {
      writeFileSync(
        join(directory, ".ironexit.json"),
        JSON.stringify({
          failOn: "warn",
          disabledRules: ["DEP-001"],
          allowedPaths: ["docs/**"],
          severityOverrides: { "TH-005": "WARN" },
          maxAddedLinesWarning: 500,
        }),
      );

      const config = loadConfig({ repoRoot: directory });

      assert.equal(config.failOn, "warn");
      assert.deepEqual(config.disabledRules, ["DEP-001"]);
      assert.deepEqual(config.allowedPaths, ["docs/**"]);
      assert.equal(config.severityOverrides["TH-005"], "WARN");
      assert.equal(config.maxAddedLinesWarning, 500);
    });
  });

  it("should throw ConfigValidationError when explicit config path is missing", () => {
    withTempDir((directory) => {
      const missingPath = join(directory, "missing.json");

      assert.throws(
        () => loadConfig({ repoRoot: directory, configPath: missingPath }),
        ConfigValidationError,
      );
    });
  });

  it("should throw ConfigValidationError when JSON is malformed", () => {
    withTempDir((directory) => {
      writeFileSync(join(directory, ".ironexit.json"), "{ invalid json");

      assert.throws(() => loadConfig({ repoRoot: directory }), ConfigValidationError);
    });
  });

  it("should throw ConfigValidationError for invalid failOn value", () => {
    withTempDir((directory) => {
      writeFileSync(join(directory, ".ironexit.json"), JSON.stringify({ failOn: "ignore" }));

      assert.throws(() => loadConfig({ repoRoot: directory }), ConfigValidationError);
    });
  });

  it("should throw ConfigValidationError for invalid severityOverrides value", () => {
    withTempDir((directory) => {
      writeFileSync(
        join(directory, ".ironexit.json"),
        JSON.stringify({ severityOverrides: { "TH-001": "CRITICAL" } }),
      );

      assert.throws(() => loadConfig({ repoRoot: directory }), ConfigValidationError);
    });
  });
});
