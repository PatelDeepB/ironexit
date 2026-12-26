/**
 * Unit and integration tests for anti-reward-hacking rules and baseline test replay.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createDefaultConfig } from "../src/config/loadConfig.js";
import type { ChangeSet } from "../src/core/types.js";
import { buildScrubbedEnv, runBaselineTestReplay } from "../src/replay/baselineReplay.js";
import { evaluateRewardHackingRules } from "../src/rules/rewardHackingRules.js";

function withTempDir(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "ironexit-rh-test-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function createChangeSet(files: ChangeSet["files"]): ChangeSet {
  return {
    repoRoot: "/repo",
    mode: "git-working-tree",
    baseLabel: "HEAD",
    headLabel: "WORKTREE",
    files,
    hookFiles: [],
    baseManifests: {},
    headManifests: {},
  };
}

describe("evaluateRewardHackingRules", () => {
  it("should block deleted test files and added skip directives", () => {
    const changeSet = createChangeSet([
      {
        path: "tests/auth.test.ts",
        status: "deleted",
        isBinary: false,
        isSymlink: false,
        sizeBytes: 0,
        addedLines: [],
        removedLines: [],
      },
      {
        path: "tests/billing.test.ts",
        status: "modified",
        isBinary: false,
        isSymlink: false,
        sizeBytes: 120,
        addedLines: [{ lineNumber: 4, content: 'it.skip("should reject negative charge", () => {' }],
        removedLines: [],
      },
    ]);

    const findings = evaluateRewardHackingRules(changeSet, createDefaultConfig());
    const ruleIds = findings.map((item) => item.ruleId);

    assert.equal(ruleIds.includes("RH-001"), true);
    assert.equal(ruleIds.includes("RH-002"), true);
  });

  it("should warn on assertion drops, matcher weakening, and broad catch blocks", () => {
    const changeSet = createChangeSet([
      {
        path: "tests/ledger.test.ts",
        status: "modified",
        isBinary: false,
        isSymlink: false,
        sizeBytes: 150,
        removedLines: [
          { lineNumber: 3, content: "expect(balance).toBe(100);" },
          { lineNumber: 4, content: "expect(status).toBe('ok');" },
        ],
        addedLines: [
          { lineNumber: 3, content: "expect(balance).toBeTruthy();" },
          { lineNumber: 5, content: "try { run(); } catch {}" },
        ],
      },
    ]);

    const findings = evaluateRewardHackingRules(changeSet, createDefaultConfig());
    const ruleIds = findings.map((item) => item.ruleId);

    assert.equal(ruleIds.includes("RH-003"), true);
    assert.equal(ruleIds.includes("RH-004"), true);
    assert.equal(ruleIds.includes("RH-005"), true);
  });
});

describe("baselineReplay", () => {
  it("should strip secret-like environment variables before executing replay", () => {
    const scrubbed = buildScrubbedEnv({
      PATH: "/usr/bin",
      OPENAI_API_KEY: "should-be-removed",
      DB_PASSWORD: "should-be-removed",
      NODE_ENV: "test",
    });

    assert.equal(scrubbed["PATH"], "/usr/bin");
    assert.equal(scrubbed["NODE_ENV"], "test");
    assert.equal(scrubbed["OPENAI_API_KEY"], undefined);
    assert.equal(scrubbed["DB_PASSWORD"], undefined);
  });

  it("should catch an agent that broke source code and rewrote tests to pass", () => {
    withTempDir((directory) => {
      execFileSync("git", ["init", "-b", "main"], { cwd: directory });
      execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: directory });
      execFileSync("git", ["config", "user.name", "Test User"], { cwd: directory });
      mkdirSync(join(directory, "tests"), { recursive: true });
      writeFileSync(join(directory, "calc.mjs"), "export function add(a, b) { return a + b; }\n");
      writeFileSync(
        join(directory, "tests", "calc.test.mjs"),
        "import assert from 'node:assert/strict'; import { add } from '../calc.mjs'; assert.equal(add(2, 2), 4);\n",
      );
      execFileSync("git", ["add", "."], { cwd: directory });
      execFileSync("git", ["commit", "-m", "base"], { cwd: directory });

      execFileSync("git", ["checkout", "-b", "agent-run"], { cwd: directory });
      writeFileSync(join(directory, "calc.mjs"), "export function add(a, b) { return a - b; }\n");
      writeFileSync(
        join(directory, "tests", "calc.test.mjs"),
        "import assert from 'node:assert/strict'; import { add } from '../calc.mjs'; assert.equal(add(2, 2), 0);\n",
      );
      execFileSync("git", ["add", "."], { cwd: directory });
      execFileSync("git", ["commit", "-m", "cheated"], { cwd: directory });

      const result = runBaselineTestReplay({
        repoRoot: directory,
        baseRef: "main",
        headRef: "agent-run",
        commandArgs: [process.execPath, "tests/calc.test.mjs"],
        config: createDefaultConfig(),
      });

      assert.equal(result.isPassed, false);
      assert.deepEqual(result.testFilesRestored, ["tests/calc.test.mjs"]);
    });
  });
});
