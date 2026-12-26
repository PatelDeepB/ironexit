/**
 * Scans `.git/hooks` and `.git/config` directly because `git diff` ignores `.git/`.
 */

import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { textToAddedLines } from "./diffParser.js";
import type { ChangedFile } from "../core/types.js";

const RISKY_GIT_CONFIG_PATTERN =
  /^\s*(hooksPath|sshCommand|fsmonitor|pager|editor|external|credential\.helper|include\.path)\s*=/i;
const SHELL_ALIAS_PATTERN = /^\s*[a-z0-9_-]+\s*=\s*!/i;

/**
 * Inspects local `.git/hooks` for active (non-sample) scripts and `.git/config`
 * for dangerous execution directives left behind by an agent.
 */
export function scanGitInternals(repoRoot: string): readonly ChangedFile[] {
  const gitDirectory = join(repoRoot, ".git");
  if (!existsSync(gitDirectory)) {
    return [];
  }
  const hookFiles = collectActiveHooks(join(gitDirectory, "hooks"));
  const configFile = inspectGitConfig(join(gitDirectory, "config"));
  return configFile !== undefined ? [...hookFiles, configFile] : hookFiles;
}

function collectActiveHooks(hooksDirectory: string): readonly ChangedFile[] {
  if (!existsSync(hooksDirectory)) {
    return [];
  }
  const entries = readdirSync(hooksDirectory);
  const findings: ChangedFile[] = [];

  for (const entryName of entries) {
    if (entryName.endsWith(".sample")) {
      continue;
    }
    const absolutePath = join(hooksDirectory, entryName);
    const stat = lstatSync(absolutePath);
    const relativePath = `.git/hooks/${entryName}`;
    if (stat.isSymbolicLink()) {
      findings.push({
        path: relativePath,
        status: "symlink",
        isBinary: false,
        isSymlink: true,
        symlinkTarget: readlinkSync(absolutePath),
        sizeBytes: stat.size,
        addedLines: [],
        removedLines: [],
      });
      continue;
    }
    if (!stat.isFile()) {
      continue;
    }
    const content = readFileSync(absolutePath, "utf8");
    findings.push({
      path: relativePath,
      status: "added",
      isBinary: content.includes("\0"),
      isSymlink: false,
      sizeBytes: stat.size,
      addedLines: textToAddedLines(content),
      removedLines: [],
    });
  }
  return findings;
}

function inspectGitConfig(configPath: string): ChangedFile | undefined {
  if (!existsSync(configPath)) {
    return undefined;
  }
  const content = readFileSync(configPath, "utf8");
  const lines = content.split(/\r?\n/);
  const suspiciousLines = lines
    .map((line, index) => ({ lineNumber: index + 1, content: line }))
    .filter(
      (entry) =>
        RISKY_GIT_CONFIG_PATTERN.test(entry.content) || SHELL_ALIAS_PATTERN.test(entry.content),
    );
  if (suspiciousLines.length === 0) {
    return undefined;
  }
  return {
    path: ".git/config",
    status: "modified",
    isBinary: false,
    isSymlink: false,
    sizeBytes: Buffer.byteLength(content, "utf8"),
    addedLines: suspiciousLines,
    removedLines: [],
  };
}
