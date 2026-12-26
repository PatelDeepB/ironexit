/**
 * Non-git workspace snapshotter for before/after verification of any agent session.
 */

import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

import { WorkspaceSnapshotError } from "../core/errors.js";
import { isIgnoredDirectory, isManifestPath, normalizeRelativePath } from "../core/paths.js";
import type { ChangedFile, ChangeSet } from "../core/types.js";
import { textToAddedLines } from "./diffParser.js";
import { scanGitInternals } from "./hookScanner.js";

/** Stored metadata for one file captured in a workspace snapshot. */
export interface SnapshotFileEntry {
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly isBinary: boolean;
  readonly isSymlink: boolean;
  readonly symlinkTarget?: string;
}

/** Serializable snapshot capturing file hashes across a directory tree. */
export interface WorkspaceSnapshot {
  readonly version: string;
  readonly createdAt: string;
  readonly rootPath: string;
  readonly entries: Readonly<Record<string, SnapshotFileEntry>>;
}

const SNAPSHOT_VERSION = "1.0.0";

/** Walks `rootPath` and creates a cryptographic hash snapshot of all non-ignored files. */
export function createWorkspaceSnapshot(options: {
  readonly rootPath: string;
  readonly ignoredDirectories: readonly string[];
}): WorkspaceSnapshot {
  const absoluteRoot = resolve(options.rootPath);
  if (!existsSync(absoluteRoot)) {
    throw new WorkspaceSnapshotError(`Workspace path does not exist: ${absoluteRoot}`, {
      rootPath: absoluteRoot,
    });
  }
  const entries: Record<string, SnapshotFileEntry> = {};
  walkDirectory(absoluteRoot, "", options.ignoredDirectories, entries);
  return {
    version: SNAPSHOT_VERSION,
    createdAt: new Date().toISOString(),
    rootPath: absoluteRoot,
    entries,
  };
}

/** Writes a workspace snapshot JSON file to `snapshotPath`. */
export function saveSnapshot(snapshot: WorkspaceSnapshot, snapshotPath: string): void {
  writeFileSync(resolve(snapshotPath), JSON.stringify(snapshot, null, 2), "utf8");
}

/** Loads and validates a previously saved workspace snapshot file. */
export function loadSnapshot(snapshotPath: string): WorkspaceSnapshot {
  const resolvedPath = resolve(snapshotPath);
  if (!existsSync(resolvedPath)) {
    throw new WorkspaceSnapshotError(`Snapshot file not found: ${resolvedPath}`, {
      snapshotPath: resolvedPath,
    });
  }
  try {
    const parsed = JSON.parse(readFileSync(resolvedPath, "utf8")) as Partial<WorkspaceSnapshot>;
    if (typeof parsed.entries !== "object" || parsed.entries === null) {
      throw new WorkspaceSnapshotError("Snapshot file is missing valid entries map.", {
        snapshotPath: resolvedPath,
      });
    }
    return parsed as WorkspaceSnapshot;
  } catch (error) {
    if (error instanceof WorkspaceSnapshotError) {
      throw error;
    }
    throw new WorkspaceSnapshotError(
      `Failed to parse snapshot file: ${resolvedPath}`,
      { snapshotPath: resolvedPath },
      error,
    );
  }
}

/** Compares a baseline snapshot with the current filesystem to build a ChangeSet. */
export function diffAgainstSnapshot(options: {
  readonly rootPath: string;
  readonly snapshot: WorkspaceSnapshot;
  readonly ignoredDirectories: readonly string[];
}): ChangeSet {
  const current = createWorkspaceSnapshot({
    rootPath: options.rootPath,
    ignoredDirectories: options.ignoredDirectories,
  });
  const allPaths = new Set<string>([
    ...Object.keys(options.snapshot.entries),
    ...Object.keys(current.entries),
  ]);
  const files: ChangedFile[] = [];
  const headManifests: Record<string, string> = {};

  for (const relativePath of allPaths) {
    const before = options.snapshot.entries[relativePath];
    const after = current.entries[relativePath];
    if (before !== undefined && after !== undefined && before.sha256 === after.sha256) {
      continue;
    }
    const changed = buildSnapshotChangedFile(current.rootPath, relativePath, before, after);
    files.push(changed);
    if (after !== undefined && !after.isBinary && isManifestPath(relativePath)) {
      headManifests[relativePath] = readFileSync(join(current.rootPath, relativePath), "utf8");
    }
  }

  return {
    repoRoot: current.rootPath,
    mode: "snapshot",
    baseLabel: options.snapshot.createdAt,
    headLabel: "CURRENT_WORKSPACE",
    files,
    hookFiles: scanGitInternals(current.rootPath),
    baseManifests: {},
    headManifests,
  };
}

function walkDirectory(
  rootPath: string,
  relativePrefix: string,
  ignoredDirectories: readonly string[],
  entries: Record<string, SnapshotFileEntry>,
): void {
  const currentDir = relativePrefix.length === 0 ? rootPath : join(rootPath, relativePrefix);
  for (const itemName of readdirSync(currentDir)) {
    const nextRelative = normalizeRelativePath(
      relativePrefix.length === 0 ? itemName : `${relativePrefix}/${itemName}`,
    );
    const fullPath = join(rootPath, nextRelative);
    const stat = lstatSync(fullPath);

    if (stat.isSymbolicLink()) {
      const target = readlinkSync(fullPath);
      entries[nextRelative] = {
        sha256: createHash("sha256").update(`symlink:${target}`).digest("hex"),
        sizeBytes: stat.size,
        isBinary: false,
        isSymlink: true,
        symlinkTarget: target,
      };
      continue;
    }
    if (stat.isDirectory()) {
      if (!isIgnoredDirectory(itemName, ignoredDirectories)) {
        walkDirectory(rootPath, nextRelative, ignoredDirectories, entries);
      }
      continue;
    }
    if (!stat.isFile()) {
      continue;
    }
    const content = readFileSync(fullPath);
    entries[nextRelative] = {
      sha256: createHash("sha256").update(content).digest("hex"),
      sizeBytes: stat.size,
      isBinary: content.includes(0),
      isSymlink: false,
    };
  }
}

function buildSnapshotChangedFile(
  rootPath: string,
  relativePath: string,
  before: SnapshotFileEntry | undefined,
  after: SnapshotFileEntry | undefined,
): ChangedFile {
  if (after === undefined) {
    return {
      path: relativePath,
      status: "deleted",
      isBinary: before?.isBinary ?? false,
      isSymlink: before?.isSymlink ?? false,
      sizeBytes: 0,
      addedLines: [],
      removedLines: [],
    };
  }
  if (after.isSymlink) {
    return {
      path: relativePath,
      status: "symlink",
      isBinary: false,
      isSymlink: true,
      ...(after.symlinkTarget !== undefined ? { symlinkTarget: after.symlinkTarget } : {}),
      sizeBytes: after.sizeBytes,
      addedLines: [],
      removedLines: [],
    };
  }
  const text = after.isBinary ? "" : readFileSync(join(rootPath, relativePath), "utf8");
  return {
    path: relativePath,
    status: before === undefined ? "added" : "modified",
    isBinary: after.isBinary,
    isSymlink: false,
    sizeBytes: after.sizeBytes,
    addedLines: textToAddedLines(text),
    removedLines: [],
  };
}
