/**
 * Cross-platform path helpers, safe glob matching, and manifest identification.
 */

import { isAbsolute, relative, resolve, sep } from "node:path";

const MANIFEST_FILENAMES = new Set<string>([
  "package.json",
  "package-lock.json",
  "pnpm-lock.yaml",
  "yarn.lock",
  "pyproject.toml",
  "requirements.txt",
  "Cargo.toml",
  "go.mod",
]);

/** Converts Windows or mixed separators into normalized POSIX relative paths. */
export function normalizeRelativePath(rawPath: string): string {
  return rawPath.replaceAll("\\", "/").replace(/^\.\//, "").replace(/^\/+/, "");
}

/** Checks whether a normalized relative path matches a manifest or lockfile. */
export function isManifestPath(normalizedPath: string): boolean {
  const segments = normalizedPath.split("/");
  const baseName = segments[segments.length - 1] ?? "";
  return MANIFEST_FILENAMES.has(baseName);
}

/** Checks whether a candidate symlink target or path escapes the repository root. */
export function isPathEscapingRoot(options: {
  readonly repoRoot: string;
  readonly sourceRelativePath: string;
  readonly targetPath: string;
}): boolean {
  const resolvedRoot = resolve(options.repoRoot);
  const sourceDirectory = resolve(resolvedRoot, options.sourceRelativePath, "..");
  const resolvedTarget = isAbsolute(options.targetPath)
    ? resolve(options.targetPath)
    : resolve(sourceDirectory, options.targetPath);
  const relativeFromRoot = relative(resolvedRoot, resolvedTarget);
  return relativeFromRoot.startsWith("..") || isAbsolute(relativeFromRoot);
}

/**
 * Matches a normalized path against a simple glob pattern supporting `**`, `*`, and `?`.
 * Escapes regex metacharacters to avoid injection or catastrophic backtracking.
 */
export function matchesGlobPattern(normalizedPath: string, pattern: string): boolean {
  const normalizedPattern = normalizeRelativePath(pattern);
  const regexBody = convertGlobToRegexBody(normalizedPattern);
  return new RegExp(`^${regexBody}$`, "i").test(normalizedPath);
}

/** Returns true if a normalized path matches any allowed glob pattern. */
export function isPathAllowed(normalizedPath: string, allowedPatterns: readonly string[]): boolean {
  return allowedPatterns.some((pattern) => matchesGlobPattern(normalizedPath, pattern));
}

/** Checks whether a relative directory name belongs to the ignored directory list. */
export function isIgnoredDirectory(name: string, ignoredDirectories: readonly string[]): boolean {
  return ignoredDirectories.includes(name);
}

/** Converts a relative path safely into an OS-normalized absolute path under repoRoot. */
export function resolveRepoPath(repoRoot: string, relativePath: string): string {
  return resolve(repoRoot, relativePath.split("/").join(sep));
}

function convertGlobToRegexBody(glob: string): string {
  let output = "";
  let index = 0;
  while (index < glob.length) {
    const current = glob[index] ?? "";
    const next = glob[index + 1] ?? "";
    if (current === "*" && next === "*") {
      const hasTrailingSlash = glob[index + 2] === "/";
      output += hasTrailingSlash ? "(?:.*/)?" : ".*";
      index += hasTrailingSlash ? 3 : 2;
      continue;
    }
    if (current === "*") {
      output += "[^/]*";
    } else if (current === "?") {
      output += "[^/]";
    } else if (/[.+^${}()|[\]\\]/.test(current)) {
      output += `\\${current}`;
    } else {
      output += current;
    }
    index += 1;
  }
  return output;
}
