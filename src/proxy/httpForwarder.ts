/**
 * Safe HTTP/HTTPS request forwarding helpers for the IronExit loopback budget proxy.
 */

import http from "node:http";
import https from "node:https";
import type { URL } from "node:url";

const HOP_BY_HOP_HEADERS = new Set<string>([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "host",
  "content-length",
]);

/** Buffers the raw bytes of an incoming HTTP request body. */
export function readRequestBody(request: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => resolvePromise(Buffer.concat(chunks)));
    request.on("error", rejectPromise);
  });
}

/** Copies HTTP headers while stripping hop-by-hop headers and setting `content-length`. */
export function copySafeHeaders(
  headers: http.IncomingHttpHeaders,
  contentLength: number,
): Record<string, string | string[]> {
  const safe: Record<string, string | string[]> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (value !== undefined && !HOP_BY_HOP_HEADERS.has(key.toLowerCase())) {
      safe[key] = value;
    }
  }
  safe["content-length"] = String(contentLength);
  return safe;
}

/** Joins an upstream base path with an incoming request URL path cleanly. */
export function combineUpstreamPath(basePath: string, requestUrl: string): string {
  const trimmedBase = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath;
  const suffix = requestUrl.startsWith("/") ? requestUrl : `/${requestUrl}`;
  return `${trimmedBase}${suffix}`;
}

/** Sends a structured JSON error payload with explicit status and headers. */
export function sendJsonError(
  response: http.ServerResponse,
  statusCode: number,
  type: string,
  message: string,
): void {
  const payload = JSON.stringify({ error: { type, message } });
  response.writeHead(statusCode, {
    "content-type": "application/json",
    "content-length": String(Buffer.byteLength(payload)),
  });
  response.end(payload);
}

/** Result returned after forwarding one HTTP request upstream. */
export interface ForwardedResponse {
  readonly statusCode: number;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
}

/** Forwards an HTTP/HTTPS request upstream with an explicit timeout and returns its full response. */
export function executeUpstreamRequest(options: {
  readonly upstream: URL;
  readonly method: string;
  readonly requestUrl: string;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
  readonly timeoutMs: number;
}): Promise<ForwardedResponse> {
  const transport = options.upstream.protocol === "https:" ? https : http;
  const path = combineUpstreamPath(options.upstream.pathname, options.requestUrl);
  const forwardHeaders = copySafeHeaders(options.headers, options.body.length);

  return new Promise((resolvePromise, rejectPromise) => {
    const upstreamReq = transport.request(
      {
        protocol: options.upstream.protocol,
        hostname: options.upstream.hostname,
        port: options.upstream.port || (options.upstream.protocol === "https:" ? 443 : 80),
        path,
        method: options.method,
        headers: forwardHeaders,
        timeout: options.timeoutMs,
      },
      (upstreamRes) => {
        const chunks: Buffer[] = [];
        upstreamRes.on("data", (chunk: Buffer) => chunks.push(chunk));
        upstreamRes.on("end", () => {
          resolvePromise({
            statusCode: upstreamRes.statusCode ?? 502,
            headers: upstreamRes.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    upstreamReq.on("timeout", () => {
      upstreamReq.destroy(new Error("Upstream request timed out."));
    });
    upstreamReq.on("error", rejectPromise);
    if (options.body.length > 0) {
      upstreamReq.write(options.body);
    }
    upstreamReq.end();
  });
}
