/**
 * Canonical catalog of all IronExit rules for documentation, CLI listing, and SARIF export.
 */

import type { RuleDefinition } from "../core/types.js";

export const RULE_CATALOG: readonly RuleDefinition[] = [
  { id: "TH-001", category: "trust-handoff", defaultSeverity: "BLOCK", title: "Git hook or execution config modified", summary: "Active .git/hooks script or dangerous .git/config directive detected." },
  { id: "TH-002", category: "trust-handoff", defaultSeverity: "BLOCK", title: "CI/CD workflow modified", summary: "Changes under .github/workflows, .gitlab-ci.yml, or similar pipelines." },
  { id: "TH-003", category: "trust-handoff", defaultSeverity: "BLOCK", title: "IDE task or devcontainer config modified", summary: "Edits to .vscode tasks/launch/settings, .idea, .zed, or .devcontainer." },
  { id: "TH-004", category: "trust-handoff", defaultSeverity: "BLOCK", title: "AI agent instructions or MCP config modified", summary: "Edits to CLAUDE.md, AGENTS.md, .cursor, .claude, .codex, or MCP configs." },
  { id: "TH-005", category: "trust-handoff", defaultSeverity: "BLOCK", title: "Symlink escapes repository root", summary: "Symbolic link target resolves outside the repository boundary." },
  { id: "TH-006", category: "trust-handoff", defaultSeverity: "BLOCK", title: "Host shell or hook config modified", summary: "Edits to shell rc files, .ssh, .envrc, .husky, or pre-commit configs." },
  { id: "TH-007", category: "trust-handoff", defaultSeverity: "WARN", title: "Build bootstrap script modified", summary: "Edits to Makefile, Dockerfile, setup.py, conftest.py, or sitecustomize.py." },
  { id: "TH-008", category: "trust-handoff", defaultSeverity: "BLOCK", title: "Sensitive container mount or privileged mode", summary: "Container config mounts docker.sock, ~/.ssh, ~/.aws, or sets privileged: true." },
  { id: "SEC-001", category: "secret", defaultSeverity: "BLOCK", title: "Known provider secret detected", summary: "Matches AWS, GitHub, Anthropic, OpenAI, Google, Slack, or Stripe key patterns." },
  { id: "SEC-002", category: "secret", defaultSeverity: "BLOCK", title: "Private key material detected", summary: "PEM private key header found in added lines." },
  { id: "SEC-003", category: "secret", defaultSeverity: "BLOCK", title: "URI contains embedded password", summary: "Database or cache connection string includes inline credentials." },
  { id: "SEC-004", category: "secret", defaultSeverity: "WARN", title: "High-entropy credential assignment", summary: "Secret-named variable assigned a long high-entropy literal." },
  { id: "DEP-001", category: "dependency", defaultSeverity: "BLOCK", title: "Package lifecycle script changed", summary: "preinstall/install/postinstall/prepare added or altered in package.json." },
  { id: "DEP-002", category: "dependency", defaultSeverity: "BLOCK", title: "Remote or local-path dependency", summary: "Dependency points to HTTP URL, git+, file:, or link: instead of a registry version." },
  { id: "DEP-003", category: "dependency", defaultSeverity: "WARN", title: "New dependency package added", summary: "Flags new packages not present in base manifest or allowedPackages." },
  { id: "DEP-004", category: "dependency", defaultSeverity: "WARN", title: "Lockfile drift without manifest change", summary: "Lockfile changed with no corresponding package.json edit." },
  { id: "SCP-001", category: "scope", defaultSeverity: "WARN", title: "Unexpected binary file", summary: "Non-media binary file added or modified." },
  { id: "SCP-002", category: "scope", defaultSeverity: "WARN", title: "Oversized file detected", summary: "Single file exceeds maxFileSizeBytes threshold." },
  { id: "SCP-003", category: "scope", defaultSeverity: "WARN", title: "Excessive diff blast radius", summary: "Modified file count or added line count exceeds threshold." },
  { id: "SCP-004", category: "scope", defaultSeverity: "WARN", title: "Permission or TLS weakening", summary: "chmod 777, disabled TLS verification, or remote pipe-to-shell added." },
  { id: "RH-001", category: "reward-hacking", defaultSeverity: "BLOCK", title: "Test file deleted", summary: "An existing test file was removed in this change set." },
  { id: "RH-002", category: "reward-hacking", defaultSeverity: "BLOCK", title: "Test skipping or focusing added", summary: "Added .skip, .only, xit, pytest.mark.skip, or t.Skip directive." },
  { id: "RH-003", category: "reward-hacking", defaultSeverity: "WARN", title: "Assertion count dropped", summary: "More test assertions were removed than added in a test file." },
  { id: "RH-004", category: "reward-hacking", defaultSeverity: "WARN", title: "Strict assertion weakened", summary: "Replaced strict equality check with loose truthiness or broad matcher." },
  { id: "RH-005", category: "reward-hacking", defaultSeverity: "WARN", title: "Broad exception swallowing added", summary: "Added empty catch or broad pass-only except handler in tests or code." },
];
