/**
 * Typed error classes for explicit, contextual failure handling across IronExit.
 */

export type AirlockErrorCode =
  | "CONFIG_INVALID"
  | "GIT_FAILED"
  | "WORKSPACE_SNAPSHOT_FAILED"
  | "REPLAY_FAILED"
  | "RUNTIME_FAILED"
  | "PROXY_FAILED"
  | "INVALID_ARGUMENT";

/** Base class for all expected IronExit operational errors. */
export class AirlockError extends Error {
  public readonly code: AirlockErrorCode;
  public readonly timestamp: string;
  public readonly context: Readonly<Record<string, unknown>>;

  constructor(options: {
    code: AirlockErrorCode;
    message: string;
    context?: Readonly<Record<string, unknown>>;
    cause?: unknown;
  }) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = new.target.name;
    this.code = options.code;
    this.timestamp = new Date().toISOString();
    this.context = options.context ?? {};
  }
}

/** Raised when `.ironexit.json` or CLI overrides fail boundary validation. */
export class ConfigValidationError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>, cause?: unknown) {
    super({
      code: "CONFIG_INVALID",
      message,
      ...(context !== undefined ? { context } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

/** Raised when invoking `git` fails or returns unusable output. */
export class GitExecutionError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>, cause?: unknown) {
    super({
      code: "GIT_FAILED",
      message,
      ...(context !== undefined ? { context } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

/** Raised when reading or comparing workspace filesystem snapshots fails. */
export class WorkspaceSnapshotError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>, cause?: unknown) {
    super({
      code: "WORKSPACE_SNAPSHOT_FAILED",
      message,
      ...(context !== undefined ? { context } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

/** Raised when executing baseline test replay fails outside normal test failures. */
export class ReplayExecutionError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>, cause?: unknown) {
    super({
      code: "REPLAY_FAILED",
      message,
      ...(context !== undefined ? { context } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

/** Raised when CLI flags or positional arguments are missing or invalid. */
export class InvalidArgumentError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>) {
    super({
      code: "INVALID_ARGUMENT",
      message,
      ...(context !== undefined ? { context } : {}),
    });
  }
}

/** Raised when starting or monitoring a wrapped runtime agent command fails. */
export class RuntimeExecutionError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>, cause?: unknown) {
    super({
      code: "RUNTIME_FAILED",
      message,
      ...(context !== undefined ? { context } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}

/** Raised when the local API budget proxy cannot bind or validate configuration. */
export class ProxyExecutionError extends AirlockError {
  constructor(message: string, context?: Readonly<Record<string, unknown>>, cause?: unknown) {
    super({
      code: "PROXY_FAILED",
      message,
      ...(context !== undefined ? { context } : {}),
      ...(cause !== undefined ? { cause } : {}),
    });
  }
}
