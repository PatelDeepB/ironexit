# Changelog

All notable changes to `ironexit` are tracked in this file.
Format follows Keep a Changelog and Conventional Commits.

## [0.2.0] - 2026-12-26

### Fixed
- **PR #10 (`fix/action-marketplace-description`):** Shortened `action.yml` description to 117 characters to satisfy GitHub Marketplace's 125-character limit.

### Added
- **PR #9 (`feat/release-v0-2-and-npm-prep`):** Wired `ironexit run`, `ironexit proxy`, and `ironexit doctor` into the CLI and programmatic exports, bumped package version to `0.2.0`, added CLI integration tests for `doctor` and `run`, and updated README documentation for v0.2 workflows.
- **PR #8 (`feat/cost-and-budget-proxy`):** Zero-dependency loopback API budget proxy (`127.0.0.1`) with Anthropic/OpenAI token spend tracking, hard `maxUsd`/`maxRequests` HTTP 429 kill switches, SHA-256 duplicate-request loop breaker (no prompt storage), silent `HTTP 200` fallback/refusal/schema-failure anomaly detector, and local mock-upstream integration tests.
- **PR #7 (`feat/runtime-sandbox-wrapper`):** OS-aware sandbox backend selector (`bubblewrap` on Linux, `sandbox-exec` Seatbelt on macOS, honest `scrubbed-env` fallback on Windows), pure repeated-line loop detector, disk-growth and timeout circuit breakers, `--allow-env` opt-in scrubbing, and automatic post-run Exit Airlock scan with unit and integration tests.

## [0.1.0] - 2026-12-26

### Added
- **PR #6 (`docs/demo-gif-and-readme`):** Real CLI-recorded terminal demo GIF (`assets/demo.gif`), ready-to-copy GitHub Actions workflow template (`docs/github-actions-workflow.yml`), and comprehensive user-friendly `README.md` with quickstart, architecture diagram, rules table, comparison, and troubleshooting guide.
- **PR #5 (`feat/cli-formatters-and-init`):** Scan orchestrator (`runAirlockScan`), policy override engine, terminal/JSON/SARIF 2.1.0 formatters, strict CLI parser and handlers (`scan`, `snapshot`, `verify`, `replay`, `init`, `rules`), public library exports (`src/index.ts`), and end-to-end CLI integration tests.
- **PR #4 (`feat/anti-reward-hacking-and-replay`):** Anti-reward-hacking rules (`RH-001`..`RH-005` catching deleted tests, `.skip`/`.only`, dropped assertions, weakened matchers, and broad exception swallowing) plus isolated cross-commit baseline test replay with scrubbed environment variables and integration tests.
- **PR #3 (`feat/trust-handoff-and-secret-rules`):** Trust-handoff rules (`TH-001`..`TH-008`), redacted secret detection (`SEC-001`..`SEC-004` with Shannon entropy heuristic), dependency/lockfile/scope/permission-widening rules (`DEP-001`..`DEP-004`, `SCP-001`..`SCP-004`), canonical rule catalog, and attack/benign unit tests.
- **PR #2 (`feat/git-and-workspace-scanner`):** Cross-platform path/glob utilities (`isPathEscapingRoot`, safe regex glob conversion), shell-free `git` command runner (`execFileSync`), unified diff parser, `.git/hooks` + `.git/config` internal scanner, git ref/working-tree `ChangeSet` collector, and non-git workspace hash snapshotter with unit tests.
- **PR #1 (`feat/project-foundation`):** Repository configuration (`tsconfig.json`, `action.yml`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`), core constants, strict TypeScript domain types, typed error hierarchy (`AirlockError`, `ConfigValidationError`, `GitExecutionError`, `WorkspaceSnapshotError`, `ReplayExecutionError`), and validated `.ironexit.json` policy loader with unit tests.
