# Changelog

All notable changes to `ironexit` are tracked in this file.
Format follows Keep a Changelog and Conventional Commits.

## [0.1.0] - 2026-12-26

### Added
- **PR #2 (`feat/git-and-workspace-scanner`):** Cross-platform path/glob utilities (`isPathEscapingRoot`, safe regex glob conversion), shell-free `git` command runner (`execFileSync`), unified diff parser, `.git/hooks` + `.git/config` internal scanner, git ref/working-tree `ChangeSet` collector, and non-git workspace hash snapshotter with unit tests.
- **PR #1 (`feat/project-foundation`):** Repository configuration (`tsconfig.json`, `action.yml`, `.gitignore`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`), core constants, strict TypeScript domain types, typed error hierarchy (`AirlockError`, `ConfigValidationError`, `GitExecutionError`, `WorkspaceSnapshotError`, `ReplayExecutionError`), and validated `.ironexit.json` policy loader with unit tests.
