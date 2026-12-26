/**
 * Shared constants governing IronExit defaults, limits, and exit codes.
 */

export const TOOL_NAME = "ironexit";
export const TOOL_VERSION = "0.1.0";
export const DEFAULT_CONFIG_FILENAME = ".ironexit.json";
export const DEFAULT_SNAPSHOT_FILENAME = ".ironexit-snapshot.json";

export const EXIT_CODE_PASS = 0;
export const EXIT_CODE_BLOCK = 1;
export const EXIT_CODE_ERROR = 2;

export const MAX_FILE_SIZE_BYTES = 1_048_576;
export const MAX_ADDED_LINES_WARNING = 1_500;
export const MAX_MODIFIED_FILES_WARNING = 40;
export const MAX_GIT_BUFFER_BYTES = 32 * 1024 * 1024;
export const GIT_TIMEOUT_MS = 15_000;
export const DEFAULT_REPLAY_TIMEOUT_MS = 120_000;
export const MIN_SECRET_ENTROPY = 3.6;
export const MIN_ENTROPY_TOKEN_LENGTH = 24;
export const RULE_SCHEMA_VERSION = "1.0.0";
