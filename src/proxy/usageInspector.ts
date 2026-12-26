/**
 * Parses LLM API token usage and silent-anomaly markers without storing prompts or secrets.
 */

import { createHash } from "node:crypto";

/** Token counts extracted from Anthropic or OpenAI style JSON responses. */
export interface ParsedUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

/** Per-million token rates used to compute estimated session spend. */
export interface TokenPricing {
  readonly inputPerMillionUsd: number;
  readonly outputPerMillionUsd: number;
}

/** Extracts input/output token counts from Anthropic or OpenAI JSON response payloads. */
export function parseUsageFromResponseBody(rawBody: string): ParsedUsage {
  try {
    const parsed = JSON.parse(rawBody) as Record<string, unknown>;
    const usage = parsed["usage"];
    if (typeof usage !== "object" || usage === null || Array.isArray(usage)) {
      return { inputTokens: 0, outputTokens: 0 };
    }
    const record = usage as Record<string, unknown>;
    const inputTokens = readNonNegativeNumber(record["input_tokens"] ?? record["prompt_tokens"]);
    const outputTokens = readNonNegativeNumber(record["output_tokens"] ?? record["completion_tokens"]);
    return { inputTokens, outputTokens };
  } catch {
    return { inputTokens: 0, outputTokens: 0 };
  }
}

/** Estimates USD cost from token usage and caller-supplied per-1M pricing rates. */
export function calculateEstimatedUsd(usage: ParsedUsage, pricing: TokenPricing): number {
  const inputCost = (usage.inputTokens / 1_000_000) * pricing.inputPerMillionUsd;
  const outputCost = (usage.outputTokens / 1_000_000) * pricing.outputPerMillionUsd;
  return inputCost + outputCost;
}

/**
 * Inspects HTTP 200 responses for silent model-routing redirects, refusals, or
 * schema failures that standard HTTP-status monitoring misses.
 */
export function detectResponseAnomalies(options: {
  readonly statusCode: number;
  readonly headers: Readonly<Record<string, string | string[] | undefined>>;
  readonly rawBody: string;
}): readonly string[] {
  if (options.statusCode !== 200) {
    return [];
  }
  const anomalies: string[] = [];
  const fallbackHeader =
    options.headers["x-fallback-model"] ?? options.headers["x-anthropic-fallback-model"];
  if (fallbackHeader !== undefined) {
    anomalies.push("silent-fallback-header");
  }
  try {
    const parsed = JSON.parse(options.rawBody) as Record<string, unknown>;
    const stopReason = parsed["stop_reason"];
    if (stopReason === "schema_enforcement_failed") {
      anomalies.push("schema-enforcement-failed");
    } else if (stopReason === "refusal") {
      anomalies.push("silent-200-refusal");
    }
  } catch {
    return anomalies;
  }
  return anomalies;
}

/** Computes a SHA-256 fingerprint of a request payload so loops are caught without storing prompts. */
export function hashRequestPayload(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

function readNonNegativeNumber(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return value;
  }
  return 0;
}
