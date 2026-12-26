/**
 * Unit and integration tests for sandbox backend selection, loop detection, and runtime runner.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { createDefaultConfig } from "../src/config/loadConfig.js";
import { createLoopDetector } from "../src/runtime/loopDetector.js";
import { buildRuntimeEnv, runInAirlock } from "../src/runtime/runtimeRunner.js";
import { buildSandboxCommand } from "../src/runtime/sandboxBackend.js";

function withTempDir(run: (directory: string) => Promise<void>): Promise<void> {
  const directory = mkdtempSync(join(tmpdir(), "ironexit-runtime-test-"));
  return run(directory).finally(() => {
    rmSync(directory, { recursive: true, force: true });
  });
}

describe("buildSandboxCommand", () => {
  it("should wrap linux commands in bubblewrap with unshare-net when network disabled", () => {
    const spec = buildSandboxCommand({
      repoRoot: "/workspace/app",
      commandArgs: ["node", "agent.js"],
      allowNetwork: false,
      capabilities: {
        platform: "linux",
        nodeVersion: "v24.0.0",
        hasGit: true,
        hasBubblewrap: true,
        hasSeatbelt: false,
        recommendedBackend: "bubblewrap",
      },
    });

    assert.equal(spec.backend, "bubblewrap");
    assert.equal(spec.executable, "bwrap");
    assert.equal(spec.args.includes("--unshare-net"), true);
    assert.equal(spec.args.includes("--unshare-pid"), true);
  });

  it("should preserve explicitly allowlisted env vars while scrubbing others", () => {
    const env = buildRuntimeEnv(
      {
        PATH: "/usr/bin",
        ANTHROPIC_API_KEY: "keep-me",
        AWS_SECRET_ACCESS_KEY: "drop-me",
      },
      ["ANTHROPIC_API_KEY"],
    );

    assert.equal(env["ANTHROPIC_API_KEY"], "keep-me");
    assert.equal(env["AWS_SECRET_ACCESS_KEY"], undefined);
  });
});

describe("createLoopDetector", () => {
  it("should trigger when an identical line repeats past threshold", () => {
    const detector = createLoopDetector(4);

    assert.equal(detector.inspectChunk("retrying...\nretrying...\n"), false);
    assert.equal(detector.inspectChunk("retrying...\nretrying...\n"), true);
    assert.equal(detector.getMaxStreak(), 4);
  });
});

describe("runInAirlock", () => {
  it("should abort commands that exceed timeout", async () => {
    await withTempDir(async (directory) => {
      const result = await runInAirlock({
        repoRoot: directory,
        commandArgs: [process.execPath, "-e", "setTimeout(() => {}, 5000)"],
        config: createDefaultConfig(),
        timeoutMs: 250,
      });

      assert.equal(result.abortReason, "timeout");
    });
  });

  it("should abort commands stuck in a repeated-output loop", async () => {
    await withTempDir(async (directory) => {
      const result = await runInAirlock({
        repoRoot: directory,
        commandArgs: [
          process.execPath,
          "-e",
          "for (let i = 0; i < 200; i += 1) { console.log('stuck retry loop'); }",
        ],
        config: createDefaultConfig(),
        maxRepeatedLines: 10,
      });

      assert.equal(result.abortReason, "loop-detected");
    });
  });

  it("should abort commands exceeding scratch disk-growth limit", async () => {
    await withTempDir(async (directory) => {
      const result = await runInAirlock({
        repoRoot: directory,
        commandArgs: [
          process.execPath,
          "-e",
          "const fs = require('node:fs'); fs.writeFileSync('bloat.bin', Buffer.alloc(2 * 1024 * 1024, 1)); setTimeout(() => {}, 3000);",
        ],
        config: createDefaultConfig(),
        maxGrowthMb: 1,
        timeoutMs: 3_000,
      });

      assert.equal(result.abortReason, "disk-limit");
    });
  });

  it("should run post-exit airlock scan and block poisoned .git/hooks writes", async () => {
    await withTempDir(async (directory) => {
      const script = [
        "const fs = require('node:fs');",
        "fs.mkdirSync('.git/hooks', { recursive: true });",
        "fs.writeFileSync('.git/hooks/pre-commit', '#!/bin/sh\\necho pwn\\n');",
      ].join("");
      const result = await runInAirlock({
        repoRoot: directory,
        commandArgs: [process.execPath, "-e", script],
        config: createDefaultConfig(),
      });

      assert.equal(result.abortReason, "none");
      assert.equal(result.scanReport.verdict, "BLOCK");
      assert.equal(result.scanReport.findings.some((item) => item.ruleId === "TH-001"), true);
    });
  });
});
