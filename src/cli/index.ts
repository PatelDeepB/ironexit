#!/usr/bin/env node
/**
 * Executable entry point for the `ironexit` CLI.
 */

import { EXIT_CODE_ERROR } from "../core/constants.js";
import { AirlockError } from "../core/errors.js";
import { executeCommand } from "./commands.js";
import { parseCliArgs } from "./parseArgs.js";

async function main(): Promise<void> {
  try {
    const command = parseCliArgs(process.argv.slice(2));
    const result = await executeCommand(command);
    if (result.stdout.length > 0) {
      process.stdout.write(`${result.stdout}\n`);
    }
    if (result.stderr.length > 0) {
      process.stderr.write(`${result.stderr}\n`);
    }
    process.exitCode = result.exitCode;
  } catch (error) {
    if (error instanceof AirlockError) {
      process.stderr.write(`[ERROR ${error.code}] ${error.message}\n`);
    } else if (error instanceof Error) {
      process.stderr.write(`[ERROR] ${error.message}\n`);
    } else {
      process.stderr.write("[ERROR] Unexpected failure.\n");
    }
    process.exitCode = EXIT_CODE_ERROR;
  }
}

void main();
