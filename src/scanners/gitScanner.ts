/**
 * Builds a structured ChangeSet from git refs or the current working tree.
 */

import { existsSync, lstatSync, readFileSync, readlinkSync } from "node:fs";

import { isManifestPath, normalizeRelativePath, resolveRepoPath } from "../core/paths.js";
import type { ChangedFile, ChangeSet, ChangeStatus } from "../core/types.js";
import { parseUnifiedDiff, textToAddedLines } from "./diffParser.js";
import {
  doesGitRefExist,
  isBinaryDiffEntry,
  readFileAtGitRef,
  resolveGitTopLevel,
  runGitCommand,
} from "./gitRunner.js";
import { scanGitInternals } from "./hookScanner.js";

/** Collects changed files, diff lines, manifests, and `.git` internals for scanning. */
export function collectGitChangeSet(options: {
  readonly repoRoot: string;
  readonly baseRef: string;
  readonly headRef?: string;
}): ChangeSet {
  const gitRoot = resolveGitTopLevel(options.repoRoot);
  const resolvedBase = resolveFallbackBaseRef(gitRoot, options.baseRef);
  const isRefMode = options.headRef !== undefined && options.headRef.length > 0;
  const headLabel = isRefMode ? (options.headRef as string) : "WORKTREE";

  const trackedEntries = parseNameStatusOutput(
    runGitCommand({
      repoRoot: gitRoot,
      args: buildDiffArgs(resolvedBase, isRefMode ? headLabel : undefined, "--name-status"),
    }).stdout,
  );
  const files = trackedEntries.map((entry) =>
    buildTrackedChangedFile({
      gitRoot,
      baseRef: resolvedBase,
      headRef: isRefMode ? headLabel : undefined,
      entry,
    }),
  );
  const untrackedFiles = isRefMode ? [] : collectUntrackedFiles(gitRoot);
  const allFiles = [...files, ...untrackedFiles];
  const manifests = collectManifestContents({
    gitRoot,
    baseRef: resolvedBase,
    headRef: isRefMode ? headLabel : undefined,
    files: allFiles,
  });

  return {
    repoRoot: gitRoot,
    mode: isRefMode ? "git-ref" : "git-working-tree",
    baseLabel: resolvedBase,
    headLabel,
    files: allFiles,
    hookFiles: scanGitInternals(gitRoot),
    baseManifests: manifests.baseManifests,
    headManifests: manifests.headManifests,
  };
}

interface NameStatusEntry {
  readonly status: ChangeStatus;
  readonly path: string;
  readonly previousPath?: string;
}

function resolveFallbackBaseRef(gitRoot: string, requestedBase: string): string {
  if (doesGitRefExist(gitRoot, requestedBase)) {
    return requestedBase;
  }
  if (doesGitRefExist(gitRoot, "HEAD")) {
    return "HEAD";
  }
  return requestedBase;
}

function buildDiffArgs(baseRef: string, headRef: string | undefined, extraFlag: string): string[] {
  if (headRef !== undefined) {
    return ["diff", "--find-renames", extraFlag, `${baseRef}..${headRef}`];
  }
  return ["diff", "--find-renames", extraFlag, baseRef];
}

function parseNameStatusOutput(output: string): readonly NameStatusEntry[] {
  const entries: NameStatusEntry[] = [];
  for (const rawLine of output.split(/\r?\n/)) {
    if (rawLine.trim().length === 0) {
      continue;
    }
    const parts = rawLine.split("\t");
    const statusCode = parts[0] ?? "";
    if (statusCode.startsWith("R") && parts[1] !== undefined && parts[2] !== undefined) {
      entries.push({
        status: "renamed",
        previousPath: normalizeRelativePath(parts[1]),
        path: normalizeRelativePath(parts[2]),
      });
    } else if (parts[1] !== undefined) {
      entries.push({
        status: mapGitStatusCode(statusCode),
        path: normalizeRelativePath(parts[1]),
      });
    }
  }
  return entries;
}

function mapGitStatusCode(code: string): ChangeStatus {
  if (code.startsWith("A")) {
    return "added";
  }
  if (code.startsWith("D")) {
    return "deleted";
  }
  return "modified";
}

function buildTrackedChangedFile(options: {
  readonly gitRoot: string;
  readonly baseRef: string;
  readonly headRef: string | undefined;
  readonly entry: NameStatusEntry;
}): ChangedFile {
  const pathArg = options.entry.path;
  const numstatArgs = [...buildDiffArgs(options.baseRef, options.headRef, "--numstat"), "--", pathArg];
  const isBinary = isBinaryDiffEntry(
    runGitCommand({ repoRoot: options.gitRoot, args: numstatArgs }).stdout,
  );
  const diffArgs = [...buildDiffArgs(options.baseRef, options.headRef, "-U0"), "--", pathArg];
  const diffOutput = isBinary
    ? ""
    : runGitCommand({ repoRoot: options.gitRoot, args: diffArgs }).stdout;
  const parsed = parseUnifiedDiff(diffOutput);
  const meta = readFileMetadata(options.gitRoot, pathArg, options.headRef);

  return {
    path: pathArg,
    ...(options.entry.previousPath !== undefined ? { previousPath: options.entry.previousPath } : {}),
    status: meta.isSymlink ? "symlink" : options.entry.status,
    isBinary,
    isSymlink: meta.isSymlink,
    ...(meta.symlinkTarget !== undefined ? { symlinkTarget: meta.symlinkTarget } : {}),
    sizeBytes: meta.sizeBytes,
    addedLines: parsed.addedLines,
    removedLines: parsed.removedLines,
  };
}

function readFileMetadata(
  gitRoot: string,
  relativePath: string,
  headRef: string | undefined,
): { readonly isSymlink: boolean; readonly symlinkTarget?: string; readonly sizeBytes: number } {
  if (headRef !== undefined) {
    const modeOutput = runGitCommand({
      repoRoot: gitRoot,
      args: ["ls-tree", headRef, "--", relativePath],
      allowFailure: true,
    }).stdout.trim();
    if (modeOutput.startsWith("120000 ")) {
      const target = readFileAtGitRef({ repoRoot: gitRoot, ref: headRef, filePath: relativePath });
      return {
        isSymlink: true,
        ...(target !== undefined ? { symlinkTarget: target.trim() } : {}),
        sizeBytes: target?.length ?? 0,
      };
    }
    const sizeText = runGitCommand({
      repoRoot: gitRoot,
      args: ["cat-file", "-s", `${headRef}:${relativePath}`],
      allowFailure: true,
    }).stdout.trim();
    return { isSymlink: false, sizeBytes: Number.parseInt(sizeText, 10) || 0 };
  }
  const absolutePath = resolveRepoPath(gitRoot, relativePath);
  if (!existsSync(absolutePath)) {
    return { isSymlink: false, sizeBytes: 0 };
  }
  const stat = lstatSync(absolutePath);
  if (stat.isSymbolicLink()) {
    return { isSymlink: true, symlinkTarget: readlinkSync(absolutePath), sizeBytes: stat.size };
  }
  return { isSymlink: false, sizeBytes: stat.size };
}

function collectUntrackedFiles(gitRoot: string): readonly ChangedFile[] {
  const output = runGitCommand({
    repoRoot: gitRoot,
    args: ["ls-files", "--others", "--exclude-standard"],
  }).stdout;
  const files: ChangedFile[] = [];

  for (const rawPath of output.split(/\r?\n/)) {
    if (rawPath.trim().length === 0) {
      continue;
    }
    const relativePath = normalizeRelativePath(rawPath);
    const absolutePath = resolveRepoPath(gitRoot, relativePath);
    if (!existsSync(absolutePath)) {
      continue;
    }
    const stat = lstatSync(absolutePath);
    if (stat.isSymbolicLink()) {
      files.push({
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
    const buffer = readFileSync(absolutePath);
    const isBinary = buffer.includes(0);
    files.push({
      path: relativePath,
      status: "added",
      isBinary,
      isSymlink: false,
      sizeBytes: stat.size,
      addedLines: isBinary ? [] : textToAddedLines(buffer.toString("utf8")),
      removedLines: [],
    });
  }
  return files;
}

function collectManifestContents(options: {
  readonly gitRoot: string;
  readonly baseRef: string;
  readonly headRef: string | undefined;
  readonly files: readonly ChangedFile[];
}): {
  readonly baseManifests: Readonly<Record<string, string>>;
  readonly headManifests: Readonly<Record<string, string>>;
} {
  const baseManifests: Record<string, string> = {};
  const headManifests: Record<string, string> = {};

  for (const file of options.files) {
    if (!isManifestPath(file.path) || file.isBinary) {
      continue;
    }
    const baseText = readFileAtGitRef({
      repoRoot: options.gitRoot,
      ref: options.baseRef,
      filePath: file.previousPath ?? file.path,
    });
    if (baseText !== undefined) {
      baseManifests[file.path] = baseText;
    }
    const headText =
      options.headRef !== undefined
        ? readFileAtGitRef({ repoRoot: options.gitRoot, ref: options.headRef, filePath: file.path })
        : readWorkingTreeText(options.gitRoot, file.path);
    if (headText !== undefined) {
      headManifests[file.path] = headText;
    }
  }
  return { baseManifests, headManifests };
}

function readWorkingTreeText(gitRoot: string, relativePath: string): string | undefined {
  const absolutePath = resolveRepoPath(gitRoot, relativePath);
  if (!existsSync(absolutePath)) {
    return undefined;
  }
  return readFileSync(absolutePath, "utf8");
}
