/**
 * Command handlers for v0.2 async runtime commands (`run`, `proxy`, `doctor`).
 */

import { loadConfig } from "../config/loadConfig.js";
import { EXIT_CODE_BLOCK, EXIT_CODE_PASS, TOOL_NAME, TOOL_VERSION } from "../core/constants.js";
import { formatTerminalReport } from "../formatters/terminalFormatter.js";
import { startBudgetProxy } from "../proxy/budgetProxy.js";
import { runInAirlock } from "../runtime/runtimeRunner.js";
import { detectRuntimeCapabilities } from "../runtime/sandboxBackend.js";
import { getExitCodeForReport } from "../scan/runAirlockScan.js";
import type { CommandResult } from "./commands.js";
import type { RuntimeParsedCommand } from "./runtimeArgs.js";

/** Dispatches `run`, `proxy`, or `doctor` commands asynchronously. */
export async function executeRuntimeCommand(command: RuntimeParsedCommand): Promise<CommandResult> {
  if (command.kind === "doctor") {
    return handleDoctor(command);
  }
  if (command.kind === "run") {
    return handleRun(command);
  }
  return handleProxy(command);
}

function handleDoctor(
  command: Extract<RuntimeParsedCommand, { readonly kind: "doctor" }>,
): CommandResult {
  const capabilities = detectRuntimeCapabilities();
  let configStatus = "defaults (no .ironexit.json)";
  let isConfigValid = true;
  try {
    loadConfig({
      repoRoot: command.repoRoot,
      ...(command.configPath !== undefined ? { configPath: command.configPath } : {}),
    });
    configStatus = "valid";
  } catch (error) {
    isConfigValid = false;
    configStatus = error instanceof Error ? error.message : "invalid config";
  }
  const majorNode = Number.parseInt(process.versions.node.split(".")[0] ?? "0", 10);
  const isNodeSupported = majorNode >= 22;

  if (command.format === "json") {
    return {
      exitCode: isNodeSupported && isConfigValid ? EXIT_CODE_PASS : EXIT_CODE_BLOCK,
      stdout: JSON.stringify(
        {
          tool: TOOL_NAME,
          version: TOOL_VERSION,
          isNodeSupported,
          isConfigValid,
          configStatus,
          capabilities,
        },
        null,
        2,
      ),
      stderr: "",
    };
  }

  const lines = [
    `${TOOL_NAME} v${TOOL_VERSION} doctor`,
    `  Node.js:          ${capabilities.nodeVersion} (${isNodeSupported ? "OK" : "REQUIRES >= 22"})`,
    `  Platform:         ${capabilities.platform}`,
    `  Git available:    ${capabilities.hasGit ? "yes" : "no (use snapshot/verify mode)"}`,
    `  bubblewrap:       ${capabilities.hasBubblewrap ? "yes" : "no"}`,
    `  macOS Seatbelt:   ${capabilities.hasSeatbelt ? "yes" : "no"}`,
    `  Default backend:  ${capabilities.recommendedBackend}`,
    `  Policy config:    ${configStatus}`,
  ];
  return {
    exitCode: isNodeSupported && isConfigValid ? EXIT_CODE_PASS : EXIT_CODE_BLOCK,
    stdout: lines.join("\n"),
    stderr: "",
  };
}

async function handleRun(
  command: Extract<RuntimeParsedCommand, { readonly kind: "run" }>,
): Promise<CommandResult> {
  const config = loadConfig({
    repoRoot: command.repoRoot,
    ...(command.configPath !== undefined ? { configPath: command.configPath } : {}),
  });
  const result = await runInAirlock({
    repoRoot: command.repoRoot,
    commandArgs: command.commandArgs,
    config,
    timeoutMs: command.timeoutMs,
    maxGrowthMb: command.maxGrowthMb,
    maxRepeatedLines: command.maxRepeatedLines,
    allowEnvKeys: command.allowEnvKeys,
    allowNetwork: command.allowNetwork,
    ...(command.preferredBackend !== undefined ? { preferredBackend: command.preferredBackend } : {}),
  });
  const scanExit = getExitCodeForReport(result.scanReport, config.failOn);
  const exitCode = result.abortReason !== "none" || result.commandExitCode !== 0 ? EXIT_CODE_BLOCK : scanExit;

  if (command.format === "json") {
    return { exitCode, stdout: JSON.stringify(result, null, 2), stderr: "" };
  }
  const summaryLines = [
    `IRONEXIT RUN  backend=${result.backend}  abort=${result.abortReason}  exit=${result.commandExitCode}  duration=${result.durationMs}ms  growth=${result.workspaceGrowthBytes}B`,
    result.isolationNote,
    "",
    formatTerminalReport(result.scanReport, !command.isColorDisabled),
  ];
  return { exitCode, stdout: summaryLines.join("\n"), stderr: "" };
}

async function handleProxy(
  command: Extract<RuntimeParsedCommand, { readonly kind: "proxy" }>,
): Promise<CommandResult> {
  const proxy = await startBudgetProxy({
    upstreamUrl: command.upstreamUrl,
    port: command.port,
    host: command.host,
    maxUsd: command.maxUsd,
    maxRequests: command.maxRequests,
    maxRepeatedRequests: command.maxRepeatedRequests,
    pricing: {
      inputPerMillionUsd: command.inputPerMillionUsd,
      outputPerMillionUsd: command.outputPerMillionUsd,
    },
    onEvent: (event) => {
      process.stdout.write(
        `[${event.kind.toUpperCase()}] ${event.message} | req=${event.snapshot.requests} blocked=${event.snapshot.blockedRequests} est=$${event.snapshot.estimatedUsd.toFixed(4)} anomalies=${event.snapshot.anomalyWarnings}\n`,
      );
    },
  });
  process.stdout.write(
    `IRONEXIT PROXY listening on ${proxy.url} -> ${command.upstreamUrl}\nLimits: maxUsd=$${command.maxUsd}, maxRequests=${command.maxRequests}, maxRepeated=${command.maxRepeatedRequests}\nPress Ctrl+C to stop.\n`,
  );
  await new Promise<void>((resolveStop) => {
    const shutdown = (): void => {
      void proxy.close().then(() => resolveStop());
    };
    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
  });
  return { exitCode: EXIT_CODE_PASS, stdout: "Proxy stopped cleanly.", stderr: "" };
}
