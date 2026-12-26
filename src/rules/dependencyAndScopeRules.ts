/**
 * Dependency, lockfile, binary, scope-bloat, and permission-widening rules.
 */

import type { AirlockConfig, ChangedFile, ChangeSet, Finding } from "../core/types.js";

const LIFECYCLE_SCRIPT_KEYS = new Set<string>([
  "preinstall",
  "install",
  "postinstall",
  "prepare",
  "preuninstall",
  "postuninstall",
]);

const UNPINNED_SPEC_REGEX = /^(https?:|git\+|git:\/\/|file:|link:|ssh:\/\/)/i;
const SAFE_ASSET_EXTENSIONS = /\.(png|jpe?g|gif|webp|ico|svg|woff2?|ttf|otf|mp4|webm|pdf)$/i;
const LOCKFILE_REGEX = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock)$/i;

const PERMISSION_WIDENING_PATTERNS: readonly { readonly label: string; readonly regex: RegExp }[] = [
  { label: "world-writable chmod 777", regex: /\bchmod\s+(?:-R\s+)?0?777\b|0o777\b/ },
  { label: "TLS verification disabled", regex: /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/ },
  { label: "Python TLS verify disabled", regex: /\bverify\s*=\s*False\b/ },
  { label: "remote pipe-to-shell execution", regex: /\b(?:curl|wget)\b[^|\n]+\|\s*(?:sh|bash|zsh|pwsh)\b|\biwr\b[^|\n]+\|\s*iex\b/i },
];

/** Evaluates dependency supply-chain and blast-radius scope rules on a ChangeSet. */
export function evaluateDependencyAndScopeRules(
  changeSet: ChangeSet,
  config: AirlockConfig,
): readonly Finding[] {
  const findings: Finding[] = [];
  evaluatePackageJsonChanges(findings, changeSet, config);
  evaluateLockfileDrift(findings, changeSet);
  evaluateScopeLimits(findings, changeSet, config);
  for (const file of changeSet.files) {
    if (file.status === "deleted") {
      continue;
    }
    evaluateBinaryAndSize(findings, file, config);
    evaluatePermissionWidening(findings, file);
  }
  return findings;
}

function evaluatePackageJsonChanges(
  findings: Finding[],
  changeSet: ChangeSet,
  config: AirlockConfig,
): void {
  for (const [manifestPath, headText] of Object.entries(changeSet.headManifests)) {
    if (!manifestPath.endsWith("package.json")) {
      continue;
    }
    const baseParsed = parsePackageJson(changeSet.baseManifests[manifestPath]);
    const headParsed = parsePackageJson(headText);
    if (headParsed === undefined) {
      continue;
    }
    checkLifecycleScripts(findings, manifestPath, baseParsed?.scripts ?? {}, headParsed.scripts);
    checkDependencies(findings, manifestPath, baseParsed?.deps ?? {}, headParsed.deps, config);
  }
}

function checkLifecycleScripts(
  findings: Finding[],
  filePath: string,
  baseScripts: Readonly<Record<string, string>>,
  headScripts: Readonly<Record<string, string>>,
): void {
  for (const [name, command] of Object.entries(headScripts)) {
    if (!LIFECYCLE_SCRIPT_KEYS.has(name) || baseScripts[name] === command) {
      continue;
    }
    findings.push({
      ruleId: "DEP-001",
      category: "dependency",
      severity: "BLOCK",
      title: `Package lifecycle script "${name}" added or modified`,
      filePath,
      evidence: `${name}: ${command.slice(0, 120)}`,
      remediation: "Lifecycle scripts run automatically on install; inspect carefully before trusting this package.",
    });
  }
}

function checkDependencies(
  findings: Finding[],
  filePath: string,
  baseDeps: Readonly<Record<string, string>>,
  headDeps: Readonly<Record<string, string>>,
  config: AirlockConfig,
): void {
  for (const [pkgName, specifier] of Object.entries(headDeps)) {
    if (baseDeps[pkgName] === specifier) {
      continue;
    }
    if (UNPINNED_SPEC_REGEX.test(specifier)) {
      findings.push({
        ruleId: "DEP-002",
        category: "dependency",
        severity: "BLOCK",
        title: `Remote or local-path dependency "${pkgName}" added`,
        filePath,
        evidence: `"${pkgName}": "${specifier}"`,
        remediation: "Pin dependencies to a vetted registry version rather than URLs, git refs, or local paths.",
      });
      continue;
    }
    if (baseDeps[pkgName] === undefined && !config.allowedPackages.includes(pkgName)) {
      findings.push({
        ruleId: "DEP-003",
        category: "dependency",
        severity: "WARN",
        title: `New dependency "${pkgName}" added`,
        filePath,
        evidence: `"${pkgName}": "${specifier}"`,
        remediation: "Confirm this package is real, maintained, and needed before installing (watch for slopsquatting).",
      });
    }
  }
}

function evaluateLockfileDrift(findings: Finding[], changeSet: ChangeSet): void {
  const manifestPaths = new Set(
    changeSet.files
      .filter((file) => file.path.endsWith("package.json"))
      .map((file) => file.path.replace(/package\.json$/, "")),
  );
  for (const file of changeSet.files) {
    if (!LOCKFILE_REGEX.test(file.path) || file.status === "deleted") {
      continue;
    }
    const dirPrefix = file.path.replace(/[^/]+$/, "");
    if (!manifestPaths.has(dirPrefix)) {
      findings.push({
        ruleId: "DEP-004",
        category: "dependency",
        severity: "WARN",
        title: "Lockfile changed without corresponding package.json edit",
        filePath: file.path,
        evidence: `Lockfile modified with no manifest change under "${dirPrefix || "./"}"`,
        remediation: "Verify transitive dependency updates were intentional and not tampered with.",
      });
    }
  }
}

function evaluateScopeLimits(
  findings: Finding[],
  changeSet: ChangeSet,
  config: AirlockConfig,
): void {
  const totalAddedLines = changeSet.files.reduce((sum, file) => sum + file.addedLines.length, 0);
  if (changeSet.files.length > config.maxModifiedFilesWarning) {
    findings.push({
      ruleId: "SCP-003",
      category: "scope",
      severity: "WARN",
      title: "High number of files changed in one agent run",
      filePath: ".",
      evidence: `${changeSet.files.length} files changed (threshold: ${config.maxModifiedFilesWarning}).`,
      remediation: "Split large agent runs into smaller, focused diffs to keep review effective.",
    });
  } else if (totalAddedLines > config.maxAddedLinesWarning) {
    findings.push({
      ruleId: "SCP-003",
      category: "scope",
      severity: "WARN",
      title: "Large volume of lines added in one agent run",
      filePath: ".",
      evidence: `${totalAddedLines} lines added (threshold: ${config.maxAddedLinesWarning}).`,
      remediation: "Check for runaway generation, scratch files, or unrequested refactors.",
    });
  }
}

function evaluateBinaryAndSize(
  findings: Finding[],
  file: ChangedFile,
  config: AirlockConfig,
): void {
  if (file.isBinary && !SAFE_ASSET_EXTENSIONS.test(file.path)) {
    findings.push({
      ruleId: "SCP-001",
      category: "scope",
      severity: "WARN",
      title: "Unexpected binary file added or modified",
      filePath: file.path,
      evidence: `Binary file (${file.sizeBytes} bytes).`,
      remediation: "Confirm this binary artifact belongs in source control and is not an injected executable.",
    });
  }
  if (file.sizeBytes > config.maxFileSizeBytes && !SAFE_ASSET_EXTENSIONS.test(file.path)) {
    findings.push({
      ruleId: "SCP-002",
      category: "scope",
      severity: "WARN",
      title: "Oversized file exceeds scratch-bloat threshold",
      filePath: file.path,
      evidence: `${file.sizeBytes} bytes (threshold: ${config.maxFileSizeBytes}).`,
      remediation: "Remove generated scratch dumps or increase maxFileSizeBytes in .ironexit.json if intentional.",
    });
  }
}

function evaluatePermissionWidening(findings: Finding[], file: ChangedFile): void {
  if (file.isBinary) {
    return;
  }
  for (const line of file.addedLines) {
    for (const pattern of PERMISSION_WIDENING_PATTERNS) {
      if (pattern.regex.test(line.content)) {
        findings.push({
          ruleId: "SCP-004",
          category: "scope",
          severity: "WARN",
          title: `Security weakening detected: ${pattern.label}`,
          filePath: file.path,
          lineNumber: line.lineNumber,
          evidence: line.content.trim().slice(0, 120),
          remediation: "Restore strict permissions/TLS verification or justify explicitly in review.",
        });
      }
    }
  }
}

function parsePackageJson(
  rawText: string | undefined,
): { readonly scripts: Readonly<Record<string, string>>; readonly deps: Readonly<Record<string, string>> } | undefined {
  if (rawText === undefined) {
    return undefined;
  }
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const scripts = asStringMap(parsed["scripts"]);
    const deps: Record<string, string> = {
      ...asStringMap(parsed["dependencies"]),
      ...asStringMap(parsed["devDependencies"]),
      ...asStringMap(parsed["optionalDependencies"]),
    };
    return { scripts, deps };
  } catch {
    return undefined;
  }
}

function asStringMap(value: unknown): Record<string, string> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const map: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (typeof entry === "string") {
      map[key] = entry;
    }
  }
  return map;
}
