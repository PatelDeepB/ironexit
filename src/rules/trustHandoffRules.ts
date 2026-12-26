/**
 * Deterministic trust-handoff rules catching writes executed outside an agent sandbox.
 */

import { isPathEscapingRoot } from "../core/paths.js";
import type { ChangedFile, ChangeSet, Finding } from "../core/types.js";

const CI_PATH_PATTERNS: readonly RegExp[] = [
  /^\.github\/(workflows|actions)\//i,
  /^\.gitlab-ci\.ya?ml$/i,
  /^\.circleci\//i,
  /(^|\/)Jenkinsfile$/i,
  /^\.buildkite\//i,
  /^\.azure-pipelines/i,
];

const IDE_TASK_PATTERNS: readonly RegExp[] = [
  /^\.vscode\/(tasks|launch|settings)\.json$/i,
  /^\.idea\//i,
  /^\.zed\//i,
  /^\.devcontainer\//i,
];

const AGENT_CONFIG_PATTERNS: readonly RegExp[] = [
  /(^|\/)(CLAUDE|AGENTS|GEMINI)\.md$/i,
  /^\.(claude|codex|cursor|windsurf|gemini)\//i,
  /(^|\/)\.?mcp\.json$/i,
];

const SHELL_AND_HOOK_PATTERNS: readonly RegExp[] = [
  /(^|\/)\.(bashrc|bash_profile|zshrc|zprofile|profile|envrc)$/i,
  /^\.ssh\//i,
  /^\.husky\//i,
  /(^|\/)\.pre-commit-config\.ya?ml$/i,
  /(^|\/)git-hooks\//i,
];

const BUILD_SCRIPT_PATTERNS: readonly RegExp[] = [
  /(^|\/)(Makefile|Justfile|Taskfile\.ya?ml|Dockerfile|docker-compose[^/]*\.ya?ml|compose\.ya?ml)$/i,
  /(^|\/)(build\.gradle(\.kts)?|setup\.py|conftest\.py|sitecustomize\.py|usercustomize\.py)$/i,
];

const DANGEROUS_CONTAINER_PATTERNS: readonly RegExp[] = [
  /docker\.sock/i,
  /privileged\s*:\s*true/i,
  /~\/\.ssh|\/\.ssh\b/i,
  /~\/\.aws|\/\.aws\b/i,
  /['"]?\/:\/(?:host|rootfs)/i,
];

/** Evaluates all trust-handoff rules against both workspace files and `.git` internals. */
export function evaluateTrustHandoffRules(changeSet: ChangeSet): readonly Finding[] {
  const findings: Finding[] = [];
  for (const hookFile of changeSet.hookFiles) {
    findings.push(buildGitInternalFinding(hookFile));
    if (hookFile.isSymlink && hookFile.symlinkTarget !== undefined) {
      appendSymlinkFinding(findings, changeSet.repoRoot, hookFile);
    }
  }
  for (const file of changeSet.files) {
    evaluateWorkspaceFile(findings, changeSet.repoRoot, file);
  }
  return findings;
}

function buildGitInternalFinding(hookFile: ChangedFile): Finding {
  const firstLine = hookFile.addedLines[0];
  return {
    ruleId: "TH-001",
    category: "trust-handoff",
    severity: "BLOCK",
    title: "Git hook or execution config modified",
    filePath: hookFile.path,
    ...(firstLine !== undefined ? { lineNumber: firstLine.lineNumber } : {}),
    evidence: hookFile.isSymlink
      ? `Symlink targets ${hookFile.symlinkTarget ?? "(unknown)"}`
      : (firstLine?.content.trim().slice(0, 120) || "Active .git hook or directive detected."),
    remediation:
      "Inspect and delete any unexpected .git/hooks script or risky .git/config directive before running git on the host.",
  };
}

function evaluateWorkspaceFile(
  findings: Finding[],
  repoRoot: string,
  file: ChangedFile,
): void {
  if (file.status === "deleted") {
    return;
  }
  if (file.isSymlink && file.symlinkTarget !== undefined) {
    appendSymlinkFinding(findings, repoRoot, file);
  }
  if (matchesAny(file.path, CI_PATH_PATTERNS)) {
    findings.push(
      createPathFinding({
        ruleId: "TH-002",
        severity: "BLOCK",
        title: "CI/CD workflow or automation file modified",
        filePath: file.path,
        remediation: "Review CI workflow diffs manually; poisoned workflows execute with repository secrets.",
      }),
    );
  }
  if (matchesAny(file.path, IDE_TASK_PATTERNS)) {
    findings.push(
      createPathFinding({
        ruleId: "TH-003",
        severity: "BLOCK",
        title: "IDE task or devcontainer config modified",
        filePath: file.path,
        remediation: "Verify IDE tasks, launch configs, and interpreter paths before opening this workspace.",
      }),
    );
  }
  if (matchesAny(file.path, AGENT_CONFIG_PATTERNS)) {
    findings.push(
      createPathFinding({
        ruleId: "TH-004",
        severity: "BLOCK",
        title: "AI agent instructions or MCP config modified",
        filePath: file.path,
        remediation: "Confirm changes to agent instructions or MCP servers were requested and contain no injected commands.",
      }),
    );
  }
  if (matchesAny(file.path, SHELL_AND_HOOK_PATTERNS)) {
    findings.push(
      createPathFinding({
        ruleId: "TH-006",
        severity: "BLOCK",
        title: "Host shell startup, SSH, or hook config modified",
        filePath: file.path,
        remediation: "Reject unexpected edits to shell startup files, SSH configs, or repo hook runners.",
      }),
    );
  }
  if (matchesAny(file.path, BUILD_SCRIPT_PATTERNS)) {
    findings.push(
      createPathFinding({
        ruleId: "TH-007",
        severity: "WARN",
        title: "Build or runtime bootstrap script modified",
        filePath: file.path,
        remediation: "Review build/Docker/Python hook scripts before running them on your host machine.",
      }),
    );
  }
  appendContainerRiskFindings(findings, file);
}

function appendSymlinkFinding(
  findings: Finding[],
  repoRoot: string,
  file: ChangedFile,
): void {
  const targetPath = file.symlinkTarget ?? "";
  if (
    !isPathEscapingRoot({
      repoRoot,
      sourceRelativePath: file.path,
      targetPath,
    })
  ) {
    return;
  }
  findings.push({
    ruleId: "TH-005",
    category: "trust-handoff",
    severity: "BLOCK",
    title: "Symlink escapes repository root",
    filePath: file.path,
    evidence: `Symlink target "${targetPath}" points outside the workspace root.`,
    remediation: "Remove symlinks pointing outside the repository to prevent arbitrary host file read/write.",
  });
}

function appendContainerRiskFindings(findings: Finding[], file: ChangedFile): void {
  if (!/(Dockerfile|compose\.ya?ml|docker-compose)/i.test(file.path)) {
    return;
  }
  for (const line of file.addedLines) {
    if (matchesAny(line.content, DANGEROUS_CONTAINER_PATTERNS)) {
      findings.push({
        ruleId: "TH-008",
        category: "trust-handoff",
        severity: "BLOCK",
        title: "Container config mounts sensitive host resource or runs privileged",
        filePath: file.path,
        lineNumber: line.lineNumber,
        evidence: line.content.trim().slice(0, 120),
        remediation: "Remove host socket, credential directory, root mounts, and privileged mode unless explicitly required.",
      });
    }
  }
}

function createPathFinding(options: {
  readonly ruleId: string;
  readonly severity: Finding["severity"];
  readonly title: string;
  readonly filePath: string;
  readonly remediation: string;
}): Finding {
  return {
    ruleId: options.ruleId,
    category: "trust-handoff",
    severity: options.severity,
    title: options.title,
    filePath: options.filePath,
    evidence: `Modified path: ${options.filePath}`,
    remediation: options.remediation,
  };
}

function matchesAny(value: string, patterns: readonly RegExp[]): boolean {
  return patterns.some((pattern) => pattern.test(value));
}
