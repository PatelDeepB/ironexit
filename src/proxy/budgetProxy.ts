/**
 * Loopback HTTP reverse proxy enforcing hard USD/request budgets and loop circuit breakers.
 */

import http from "node:http";
import { URL } from "node:url";

import { ProxyExecutionError } from "../core/errors.js";
import type { ProxyUsageSnapshot } from "../core/types.js";
import {
  copySafeHeaders,
  executeUpstreamRequest,
  readRequestBody,
  sendJsonError,
} from "./httpForwarder.js";
import {
  calculateEstimatedUsd,
  detectResponseAnomalies,
  hashRequestPayload,
  parseUsageFromResponseBody,
  type TokenPricing,
} from "./usageInspector.js";

const DEFAULT_UPSTREAM_TIMEOUT_MS = 60_000;

/** Structured proxy lifecycle event emitted without secrets or raw prompt bodies. */
export interface ProxyEvent {
  readonly kind: "forwarded" | "blocked" | "anomaly" | "upstream-error";
  readonly message: string;
  readonly snapshot: ProxyUsageSnapshot;
}

/** Options controlling the local loopback API budget proxy. */
export interface BudgetProxyOptions {
  readonly upstreamUrl: string;
  readonly port: number;
  readonly host?: string;
  readonly maxUsd: number;
  readonly maxRequests: number;
  readonly maxRepeatedRequests: number;
  readonly pricing: TokenPricing;
  readonly upstreamTimeoutMs?: number;
  readonly onEvent?: (event: ProxyEvent) => void;
}

/** Running proxy handle allowing clean shutdown and live usage inspection. */
export interface RunningBudgetProxy {
  readonly url: string;
  readonly port: number;
  readonly getUsageSnapshot: () => ProxyUsageSnapshot;
  readonly close: () => Promise<void>;
}

interface ProxyState {
  requests: number;
  blockedRequests: number;
  inputTokens: number;
  outputTokens: number;
  estimatedUsd: number;
  anomalyWarnings: number;
  lastHash: string;
  repeatedHashStreak: number;
}

/** Starts a local loopback budget proxy forwarding to `options.upstreamUrl`. */
export function startBudgetProxy(options: BudgetProxyOptions): Promise<RunningBudgetProxy> {
  const upstream = validateUpstreamUrl(options.upstreamUrl);
  const bindHost = options.host ?? "127.0.0.1";
  const state = createMutableProxyState();

  const server = http.createServer((clientReq, clientRes) => {
    void handleIncomingRequest({ clientReq, clientRes, upstream, options, state });
  });

  return new Promise((resolvePromise, rejectPromise) => {
    server.once("error", (error) => {
      rejectPromise(
        new ProxyExecutionError(
          `Failed to start budget proxy on ${bindHost}:${options.port}: ${error.message}`,
          { bindHost, port: options.port },
          error,
        ),
      );
    });
    server.listen(options.port, bindHost, () => {
      const address = server.address();
      const boundPort = typeof address === "object" && address !== null ? address.port : options.port;
      resolvePromise({
        url: `http://${bindHost}:${boundPort}`,
        port: boundPort,
        getUsageSnapshot: () => toSnapshot(state),
        close: () => new Promise<void>((resolveClose) => server.close(() => resolveClose())),
      });
    });
  });
}

function createMutableProxyState(): ProxyState {
  return {
    requests: 0,
    blockedRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedUsd: 0,
    anomalyWarnings: 0,
    lastHash: "",
    repeatedHashStreak: 0,
  };
}

function toSnapshot(state: ProxyState): ProxyUsageSnapshot {
  return {
    requests: state.requests,
    blockedRequests: state.blockedRequests,
    inputTokens: state.inputTokens,
    outputTokens: state.outputTokens,
    estimatedUsd: Number(state.estimatedUsd.toFixed(6)),
    anomalyWarnings: state.anomalyWarnings,
  };
}

function validateUpstreamUrl(rawUrl: string): URL {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new ProxyExecutionError(`Unsupported upstream protocol: ${parsed.protocol}`);
    }
    return parsed;
  } catch (error) {
    if (error instanceof ProxyExecutionError) {
      throw error;
    }
    throw new ProxyExecutionError(`Invalid upstream URL: ${rawUrl}`, { rawUrl }, error);
  }
}

async function handleIncomingRequest(params: {
  readonly clientReq: http.IncomingMessage;
  readonly clientRes: http.ServerResponse;
  readonly upstream: URL;
  readonly options: BudgetProxyOptions;
  readonly state: ProxyState;
}): Promise<void> {
  const { clientReq, clientRes, upstream, options, state } = params;
  const requestBody = await readRequestBody(clientReq);
  const blockReason = evaluateCircuitBreakers(state, requestBody, options);
  if (blockReason !== undefined) {
    state.blockedRequests += 1;
    options.onEvent?.({ kind: "blocked", message: blockReason, snapshot: toSnapshot(state) });
    sendJsonError(clientRes, 429, "ironexit_circuit_breaker", blockReason);
    return;
  }

  state.requests += 1;
  try {
    const forwarded = await executeUpstreamRequest({
      upstream,
      method: clientReq.method ?? "POST",
      requestUrl: clientReq.url ?? "/",
      headers: clientReq.headers,
      body: requestBody,
      timeoutMs: options.upstreamTimeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS,
    });
    recordResponseTelemetry(forwarded, clientReq.method ?? "POST", options, state);
    clientRes.writeHead(forwarded.statusCode, copySafeHeaders(forwarded.headers, forwarded.body.length));
    clientRes.end(forwarded.body);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown upstream error.";
    options.onEvent?.({ kind: "upstream-error", message, snapshot: toSnapshot(state) });
    if (!clientRes.headersSent) {
      sendJsonError(clientRes, 502, "ironexit_upstream_error", message);
    }
  }
}

function recordResponseTelemetry(
  forwarded: { readonly statusCode: number; readonly headers: http.IncomingHttpHeaders; readonly body: Buffer },
  method: string,
  options: BudgetProxyOptions,
  state: ProxyState,
): void {
  const bodyText = forwarded.body.toString("utf8");
  const usage = parseUsageFromResponseBody(bodyText);
  state.inputTokens += usage.inputTokens;
  state.outputTokens += usage.outputTokens;
  state.estimatedUsd += calculateEstimatedUsd(usage, options.pricing);

  const anomalies = detectResponseAnomalies({
    statusCode: forwarded.statusCode,
    headers: forwarded.headers,
    rawBody: bodyText,
  });
  if (anomalies.length > 0) {
    state.anomalyWarnings += anomalies.length;
    options.onEvent?.({
      kind: "anomaly",
      message: `HTTP 200 anomaly: ${anomalies.join(", ")}`,
      snapshot: toSnapshot(state),
    });
    return;
  }
  options.onEvent?.({
    kind: "forwarded",
    message: `${method} ${forwarded.statusCode} (+${usage.inputTokens}/${usage.outputTokens} tok)`,
    snapshot: toSnapshot(state),
  });
}

function evaluateCircuitBreakers(
  state: ProxyState,
  requestBody: Buffer,
  options: BudgetProxyOptions,
): string | undefined {
  if (state.requests >= options.maxRequests) {
    return `Request cap reached (${state.requests}/${options.maxRequests}).`;
  }
  if (state.estimatedUsd >= options.maxUsd) {
    return `Budget cap reached ($${state.estimatedUsd.toFixed(4)} >= $${options.maxUsd.toFixed(4)}).`;
  }
  if (requestBody.length > 0) {
    const digest = hashRequestPayload(requestBody);
    if (digest === state.lastHash) {
      state.repeatedHashStreak += 1;
    } else {
      state.lastHash = digest;
      state.repeatedHashStreak = 1;
    }
    if (state.repeatedHashStreak >= options.maxRepeatedRequests) {
      return `Identical request repeated ${state.repeatedHashStreak} times (loop breaker tripped).`;
    }
  }
  return undefined;
}
