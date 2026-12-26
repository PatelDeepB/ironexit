/**
 * Unit tests for path helpers, unified diff parsing, git scanning, and workspace snapshots.
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";

import { isPathEscapingRoot, matchesGlobPattern } from "../src/core/paths.js";
import { parseUnifiedDiff } from "../src/scanners/diffParser.js";
import { collectGitChangeSet } from "../src/scanners/gitScanner.js";
import {
  createWorkspaceSnapshot,
  diffAgainstSnapshot,
} from "../src/scanners/snapshotScanner.js";

function withTempDir(run: (directory: string) => void): void {
  const directory = mkdtempSync(join(tmpdir(), "ironexit-scan-test-"));
  try {
    run(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function initTempGitRepo(directory: string): void {
  execFileSync("git", ["init", "-b", "main"], { cwd: directory });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: directory });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: directory });
  writeFileSync(join(directory, "app.ts"), "export const value = 1;\n");
  execFileSync("git", ["add", "."], { cwd: directory });
  execFileSync("git", ["commit", "-m", "init"], { cwd: directory });
}

describe("paths helpers", () => {
  it("should match nested glob patterns accurately", () => {
    assert.equal(matchesGlobPattern(".github/workflows/ci.yml", ".github/workflows/**"), true);
    assert.equal(matchesGlobPattern("src/index.ts", ".github/workflows/**"), false);
  });

  it("should detect symlink targets escaping the repo root", () => {
    const isEscaping = isPathEscapingRoot({
      repoRoot: "/repo",
      sourceRelativePath: "src/link",
      targetPath: "../../etc/passwd",
    });

    assert.equal(isEscaping, true);
  });
});

describe("parseUnifiedDiff", () => {
  it("should extract numbered added and removed lines", () => {
    const diff = [
      "@@ -1,2 +1,2 @@",
      "-const a = 1;",
      "+const a = 2;",
      " const b = 3;",
    ].join("\n");

    const parsed = parseUnifiedDiff(diff);

    assert.deepEqual(parsed.removedLines, [{ lineNumber: 1, content: "const a = 1;" }]);
    assert.deepEqual(parsed.addedLines, [{ lineNumber: 1, content: "const a = 2;" }]);
  });
});

describe("collectGitChangeSet", () => {
  it("should detect modified files, untracked files, and active git hooks", () => {
    withTempDir((directory) => {
      initTempGitRepo(directory);
      writeFileSync(join(directory, "app.ts"), "export const value = 2;\n");
      writeFileSync(join(directory, "new.ts"), "export const added = true;\n");
      mkdirSync(join(directory, ".git", "hooks"), { recursive: true });
      writeFileSync(join(directory, ".git", "hooks", "pre-commit"), "#!/bin/sh\necho pwned\n");

      const changeSet = collectGitChangeSet({ repoRoot: directory, baseRef: "HEAD" });
      const paths = changeSet.files.map((file) => file.path);

      assert.equal(paths.includes("app.ts"), true);
      assert.equal(paths.includes("new.ts"), true);
      assert.equal(changeSet.hookFiles.length, 1);
      assert.equal(changeSet.hookFiles[0]?.path, ".git/hooks/pre-commit");
    });
  });
});

describe("snapshotScanner", () => {
  it("should detect files created or modified after snapshot baseline", () => {
    withTempDir((directory) => {
      writeFileSync(join(directory, "safe.txt"), "hello\n");
      const baseline = createWorkspaceSnapshot({
        rootPath: directory,
        ignoredDirectories: [".git", "node_modules"],
      });
      writeFileSync(join(directory, "safe.txt"), "changed\n");
      writeFileSync(join(directory, "injected.txt"), "payload\n");

      const diff = diffAgainstSnapshot({
        rootPath: directory,
        snapshot: baseline,
        ignoredDirectories: [".git", "node_modules"],
      });
      const changedPaths = diff.files.map((file) => file.path).sort();

      assert.deepEqual(changedPaths, ["injected.txt", "safe.txt"]);
    });
  });
});
