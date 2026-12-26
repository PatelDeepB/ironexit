/**
 * Integration tests for the loopback API budget proxy, loop breaker, and anomaly detector.
 */

import assert from "node:assert/strict";
import http from "node:http";
import { describe, it } from "node:test";

import { startBudgetProxy, type ProxyEvent } from "../src/proxy/budgetProxy.js";

function startMockUpstream(
  handler: (req: http.IncomingMessage, res: http.ServerResponse) => void,
): Promise<{ readonly url: string; readonly getHits: () => number; readonly close: () => Promise<void> }> {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    handler(req, res);
  });
  return new Promise((resolvePromise) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}`,
        getHits: () => hits,
        close: () => new Promise<void>((r) => server.close(() => r())),
      });
    });
  });
}

describe("budgetProxy", () => {
  it("should track token usage and block requests once maxUsd is exceeded", async () => {
    const events: ProxyEvent[] = [];
    const upstream = await startMockUpstream((_req, res) => {
      const body = JSON.stringify({ usage: { input_tokens: 500_000, output_tokens: 250_000 } });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body);
    });
    const proxy = await startBudgetProxy({
      upstreamUrl: upstream.url,
      port: 0,
      maxUsd: 1.0,
      maxRequests: 10,
      maxRepeatedRequests: 5,
      pricing: { inputPerMillionUsd: 4, outputPerMillionUsd: 20 },
      onEvent: (event) => events.push(event),
    });

    try {
      const secretHeader = "sk-ant-" + "do-not-log-this-secret-value";
      const first = await fetch(`${proxy.url}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": secretHeader },
        body: JSON.stringify({ id: 1 }),
      });
      const second = await fetch(`${proxy.url}/v1/messages`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": secretHeader },
        body: JSON.stringify({ id: 2 }),
      });

      assert.equal(first.status, 200);
      assert.equal(second.status, 429);
      assert.equal(upstream.getHits(), 1);
      assert.equal(proxy.getUsageSnapshot().estimatedUsd, 7);
      assert.equal(JSON.stringify(events).includes(secretHeader), false);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });

  it("should trip the duplicate-request loop breaker and flag HTTP 200 anomalies", async () => {
    const upstream = await startMockUpstream((_req, res) => {
      res.writeHead(200, {
        "content-type": "application/json",
        "x-fallback-model": "fallback-v1",
      });
      res.end(JSON.stringify({ stop_reason: "schema_enforcement_failed", usage: { input_tokens: 100, output_tokens: 20 } }));
    });
    const proxy = await startBudgetProxy({
      upstreamUrl: upstream.url,
      port: 0,
      maxUsd: 50,
      maxRequests: 20,
      maxRepeatedRequests: 3,
      pricing: { inputPerMillionUsd: 1, outputPerMillionUsd: 1 },
    });

    try {
      const body = JSON.stringify({ prompt: "same stuck payload" });
      const res1 = await fetch(`${proxy.url}/v1/messages`, { method: "POST", body });
      const res2 = await fetch(`${proxy.url}/v1/messages`, { method: "POST", body });
      const res3 = await fetch(`${proxy.url}/v1/messages`, { method: "POST", body });

      assert.equal(res1.status, 200);
      assert.equal(res2.status, 200);
      assert.equal(res3.status, 429);
      assert.equal(upstream.getHits(), 2);
      assert.equal(proxy.getUsageSnapshot().anomalyWarnings, 4);
    } finally {
      await proxy.close();
      await upstream.close();
    }
  });
});
