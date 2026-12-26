/**
 * Secret-detection rules that always redact raw matched material in findings.
 */

import { MIN_ENTROPY_TOKEN_LENGTH, MIN_SECRET_ENTROPY } from "../core/constants.js";
import type { ChangedFile, ChangeSet, Finding } from "../core/types.js";

interface SecretPattern {
  readonly label: string;
  readonly regex: RegExp;
}

const KNOWN_SECRET_PATTERNS: readonly SecretPattern[] = [
  { label: "AWS access key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { label: "GitHub token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/ },
  { label: "GitHub fine-grained token", regex: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { label: "Anthropic API key", regex: /\bsk-ant-[A-Za-z0-9_-]{20,}\b/ },
  { label: "OpenAI API key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/ },
  { label: "Google API key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { label: "Slack token", regex: /\bxox[baprs]-[0-9A-Za-z-]{20,}\b/ },
  { label: "Stripe live key", regex: /\b[sr]k_live_[0-9A-Za-z]{20,}\b/ },
];

const PRIVATE_KEY_HEADER_REGEX = /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----/;
const CONNECTION_URL_SECRET_REGEX = /\b(?:postgres(?:ql)?|mongodb(?:\+srv)?|mysql|redis):\/\/[^/\s:@]+:[^@\s]{6,}@/i;
const GENERIC_ASSIGNMENT_REGEX =
  /\b(?:api[_-]?key|secret|access[_-]?token|auth[_-]?token|password|private[_-]?key)\b\s*[:=]\s*["'`]([^"'`\s]{24,})["'`]/i;
const PLACEHOLDER_VALUE_REGEX =
  /(example|dummy|placeholder|sample|changeme|your[_-]|xxx+|fake|test[_-]|mock|redacted|\$\{|process\.env)/i;

/** Scans added lines across all changed files for leaked credentials without exposing values. */
export function evaluateSecretRules(changeSet: ChangeSet): readonly Finding[] {
  const findings: Finding[] = [];
  for (const file of changeSet.files) {
    if (file.isBinary || file.status === "deleted") {
      continue;
    }
    scanFileForSecrets(findings, file);
  }
  return findings;
}

/** Masks sensitive tokens so raw secrets never enter terminal, JSON, or SARIF logs. */
export function maskSecret(value: string): string {
  const visiblePrefix = value.slice(0, 4);
  return `${visiblePrefix}...[REDACTED]`;
}

/** Calculates Shannon entropy in bits per character for credential heuristics. */
export function calculateShannonEntropy(input: string): number {
  if (input.length === 0) {
    return 0;
  }
  const counts = new Map<string, number>();
  for (const char of input) {
    counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  let entropy = 0;
  for (const count of counts.values()) {
    const probability = count / input.length;
    entropy -= probability * Math.log2(probability);
  }
  return entropy;
}

function scanFileForSecrets(findings: Finding[], file: ChangedFile): void {
  for (const line of file.addedLines) {
    const knownFinding = matchKnownProviderSecret(file.path, line.lineNumber, line.content);
    if (knownFinding !== undefined) {
      findings.push(knownFinding);
      continue;
    }
    if (PRIVATE_KEY_HEADER_REGEX.test(line.content)) {
      findings.push({
        ruleId: "SEC-002",
        category: "secret",
        severity: "BLOCK",
        title: "Private key material detected",
        filePath: file.path,
        lineNumber: line.lineNumber,
        evidence: "PEM private key header detected ([REDACTED])",
        remediation: "Remove the private key immediately, rotate it, and load keys from a secret manager.",
      });
      continue;
    }
    if (CONNECTION_URL_SECRET_REGEX.test(line.content) && !PLACEHOLDER_VALUE_REGEX.test(line.content)) {
      findings.push({
        ruleId: "SEC-003",
        category: "secret",
        severity: "BLOCK",
        title: "Connection URL contains embedded credentials",
        filePath: file.path,
        lineNumber: line.lineNumber,
        evidence: "Database/service URI with embedded password ([REDACTED])",
        remediation: "Replace hardcoded credentials with environment variables or IAM authentication.",
      });
      continue;
    }
    const genericFinding = matchHighEntropyAssignment(file.path, line.lineNumber, line.content);
    if (genericFinding !== undefined) {
      findings.push(genericFinding);
    }
  }
}

function matchKnownProviderSecret(
  filePath: string,
  lineNumber: number,
  content: string,
): Finding | undefined {
  for (const pattern of KNOWN_SECRET_PATTERNS) {
    const match = pattern.regex.exec(content);
    if (match !== null) {
      return {
        ruleId: "SEC-001",
        category: "secret",
        severity: "BLOCK",
        title: `Potential ${pattern.label} leaked in diff`,
        filePath,
        lineNumber,
        evidence: `Detected ${pattern.label}: ${maskSecret(match[0])}`,
        remediation: "Revoke/rotate the credential and move it into environment variables or a secret store.",
      };
    }
  }
  return undefined;
}

function matchHighEntropyAssignment(
  filePath: string,
  lineNumber: number,
  content: string,
): Finding | undefined {
  const match = GENERIC_ASSIGNMENT_REGEX.exec(content);
  const candidate = match?.[1];
  if (candidate === undefined || candidate.length < MIN_ENTROPY_TOKEN_LENGTH) {
    return undefined;
  }
  if (PLACEHOLDER_VALUE_REGEX.test(candidate)) {
    return undefined;
  }
  const entropy = calculateShannonEntropy(candidate);
  if (entropy < MIN_SECRET_ENTROPY) {
    return undefined;
  }
  return {
    ruleId: "SEC-004",
    category: "secret",
    severity: "WARN",
    title: "High-entropy credential assignment detected",
    filePath,
    lineNumber,
    evidence: `High-entropy literal (${entropy.toFixed(2)} bits/char): ${maskSecret(candidate)}`,
    remediation: "Verify this value is not a live secret; inject runtime credentials via environment variables.",
  };
}
