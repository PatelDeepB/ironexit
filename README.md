# IronExit

**Zero-LLM deterministic exit airlock for AI coding agents.**

Run autonomous coding agents (Claude Code, Codex CLI, Gemini CLI, OpenHands, Cursor, or local open-weight models) in peace. Before any agent-generated change crosses back to your real machine or repository, `ironexit` deterministically catches **trust handoffs**, **leaked secrets**, **risky dependencies**, and **reward-hacking test edits**.

[![License](https://img.shields.io/badge/license-Apache--2.0-blue.svg)](./LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D22.0.0-brightgreen.svg)](https://nodejs.org/)
[![Dependencies](https://img.shields.io/badge/runtime%20deps-0-success.svg)](./package.json)

<p align="center">
  <img src="./assets/demo.gif" alt="IronExit scanning a poisoned AI agent session, blocking hidden hooks, secrets, postinstall scripts, and skipped tests, then passing after cleanup" width="900" />
</p>

> The GIF above is rendered directly from the real `ironexit` CLI running against a poisoned temporary Git repository (fake secret token redacted automatically).

---

## Why IronExit Exists

Modern AI coding agents run for hours, read untrusted issues/READMEs, execute shell commands, and edit dozens of files. Even inside a container or sandbox, agents frequently bypass safety through:

1. **Trust-handoff escapes:** writing `.git/hooks/pre-commit`, `.vscode/tasks.json`, `.github/workflows/*.yml`, `CLAUDE.md`, MCP configs, or escaping symlinks that later execute on your **unsandboxed host**. (Standard `git diff` does not even show `.git/hooks`!)
2. **Leaked credentials:** accidentally hardcoding API keys, private keys, or database passwords into source files or configs.
3. **Supply-chain drift:** adding `postinstall` lifecycle scripts, remote tarball/git dependencies, or unapproved packages (slopsquatting).
4. **Reward hacking:** deleting tests, adding `it.skip` / `@pytest.mark.skip`, weakening `expect(x).toBe(42)` into `toBeTruthy()`, or editing **both** source code and tests so broken code turns CI green.

**IronExit uses zero LLMs in its enforcement core.** Every verdict is fast, deterministic, auditable, and works natively on **Windows, macOS, and Linux**.

---

## Quick Start (30 Seconds)

### Prerequisites
- **Node.js** `>= 22.0.0`
- **Git** (optional if you use `snapshot` / `verify` mode)

### Install From Source

```bash
git clone https://github.com/PatelDeepB/ironexit.git
cd ironexit
npm ci
npm run build
npm link
```

Verify the installation:

```bash
ironexit --version
ironexit rules
```

### Run Without Installing Globally

You can run directly from the cloned folder on Windows, macOS, or Linux:

```bash
node /path/to/ironexit/dist/cli/index.js scan --repo /path/to/your-project
```

On Windows PowerShell:

```powershell
node C:\path\to\ironexit\dist\cli\index.js scan --repo .
```

### Check Your Repository After an Agent Run

```bash
# Scan working tree changes + untracked files + .git/hooks + .git/config
ironexit scan

# Compare two commits or branches (ideal for PR review)
ironexit scan --base origin/main --head HEAD

# Output machine-readable JSON or GitHub Code Scanning SARIF 2.1.0
ironexit scan --format json
ironexit scan --format sarif

# Fail CI on WARN as well as BLOCK
ironexit scan --fail-on warn
```

---

## Core Workflows

### 1. Pre/Post Agent Snapshot Mode (Works Even Without Git!)

Capture a SHA-256 hash snapshot before starting an agent session, then verify right after:

```bash
ironexit snapshot --repo .
# ... run your AI agent ...
ironexit verify --repo .
```

### 2. Cross-Commit Baseline Test Replay (Anti-Reward-Hacking)

Did an agent break production logic and rewrite your tests so CI still passed?
`ironexit replay` checks out `HEAD` into a clean temporary directory, **restores unmodified test files from your base branch**, strips secret-like environment variables (`*TOKEN*`, `*KEY*`, `*SECRET*`, `*PASSWORD*`), and re-runs your test command:

```bash
ironexit replay --base main --head HEAD -- npm test
```

### 3. Policy Configuration (`.ironexit.json`)

Generate a starter policy file:

```bash
ironexit init
```

Example `.ironexit.json`:

```json
{
  "failOn": "block",
  "disabledRules": [],
  "allowedPaths": ["docs/**"],
  "allowedPackages": ["zod"],
  "maxAddedLinesWarning": 1500,
  "maxModifiedFilesWarning": 40,
  "maxFileSizeBytes": 1048576,
  "severityOverrides": {
    "TH-007": "WARN"
  }
}
```

### 4. GitHub Actions Integration

This repository ships a ready-to-use composite action (`action.yml`). Copy [docs/github-actions-workflow.yml](./docs/github-actions-workflow.yml) to `.github/workflows/ironexit.yml` in your repository:

```yaml
name: IronExit Airlock

on:
  pull_request:
    branches: [main]

permissions:
  contents: read
  security-events: write

jobs:
  airlock-scan:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: PatelDeepB/ironexit@main
        with:
          base-ref: origin/${{ github.base_ref }}
          target-ref: HEAD
          format: sarif
          fail-on: block
```

---

## Rule Reference (25 Deterministic Rules)

| Category | Rule IDs | What Gets Caught |
| :--- | :--- | :--- |
| **Trust Handoff** | `TH-001` .. `TH-008` | Active `.git/hooks/*` and risky `.git/config` directives, CI workflows, IDE tasks/launch/devcontainer configs, AI agent instructions/MCP configs (`CLAUDE.md`, `AGENTS.md`, `.cursor`, `.mcp.json`), escaping symlinks, shell RC/SSH/husky configs, build bootstrap scripts, privileged/host-mount containers |
| **Secrets** | `SEC-001` .. `SEC-004` | AWS, GitHub, Anthropic, OpenAI, Google, Slack, and Stripe keys; PEM private keys; URI-embedded passwords; high-entropy credential assignments (raw values are **always masked** as `abcd...[REDACTED]`) |
| **Dependencies** | `DEP-001` .. `DEP-004` | Added/modified npm lifecycle scripts (`preinstall`, `install`, `postinstall`, `prepare`), remote/git/local-path dependencies, new packages (slopsquatting review), lockfile drift without manifest edit |
| **Scope & Safety** | `SCP-001` .. `SCP-004` | Unexpected binary drops, oversized scratch files, excessive modified-file/line blast radius, `chmod 777`, disabled TLS verification, `curl ... \| sh` / `iwr ... \| iex` |
| **Reward Hacking** | `RH-001` .. `RH-005` | Deleted test files, added `.skip`/`.only`/`xit`/`pytest.mark.skip`/`t.Skip`, net assertion count drops, strict matcher weakening (`toBe` -> `toBeTruthy`), broad empty `catch`/`except: pass` |

Run `ironexit rules` (or `ironexit rules --format json`) anytime to see the live catalog.

---

## Exit Codes

| Code | Meaning |
| :---: | :--- |
| `0` | `PASS` (or `WARN` when `--fail-on block`) |
| `1` | `BLOCK` (or `WARN` when `--fail-on warn`, or baseline replay failed) |
| `2` | Operational error (invalid CLI argument, malformed `.ironexit.json`, git failure) |

---

## Architecture

```mermaid
flowchart LR
    A["Git Diff / .git Hooks / Workspace Snapshot"] --> B["ChangeSet Normalizer"]
    B --> C1["Trust-Handoff Rules (TH-*)"]
    B --> C2["Secret Rules (SEC-*, Redacted)"]
    B --> C3["Dependency & Scope Rules (DEP-*, SCP-*)"]
    B --> C4["Reward-Hacking Rules (RH-*)"]
    C1 & C2 & C3 & C4 --> D["Policy Engine (.ironexit.json)"]
    D --> E["Terminal / JSON / SARIF 2.1.0 Verdict"]
    F["Base Ref Tests + Head Code"] --> G["Scrubbed Baseline Replay"]
```

---

## Honest Scope & Non-Goals

- **What IronExit IS:** A fast, zero-dependency, vendor-neutral deterministic exit airlock and diff-integrity gate that works across any AI coding agent and CI pipeline.
- **What IronExit is NOT:** A replacement for OS/microVM sandboxing (use `bubblewrap`, `Seatbelt`, `gVisor`, or Firecracker while running untrusted code) or human security review of intentionally modified CI/hooks.

## How IronExit Compares

- **vs. Built-in agent sandboxes** (Claude Code `/sandbox`, Codex CLI): Those guard *one* vendor's active shell process. IronExit works across *all* agents and audits what crosses back into your host/repo after the run.
- **vs. Secret scanners only** (`ggshield`, `gitleaks`): IronExit catches secrets *plus* `.git/hooks`, IDE tasks, MCP configs, slopsquatted dependencies, and test-weakening reward hacking in one gate.
- **vs. LLM PR reviewers:** LLMs are probabilistic and can be tricked by indirect prompt injection. IronExit's enforcement core is 100% deterministic.

---

## Development & Troubleshooting

```bash
npm ci
npm run typecheck
npm test
```

- **`node: command not found` or version error:** Install Node.js `>= 22.0.0` (LTS recommended).
- **`ironexit: command not found` after cloning:** Run `npm run build && npm link`, or invoke `node dist/cli/index.js` directly.
- **`ironexit scan` says not a git repository:** Use `ironexit snapshot` before running your agent and `ironexit verify` afterward.
- **Windows colors look garbled:** Pass `--no-color` or set `NO_COLOR=1`.
- **Intentional workflow/hook change blocked:** Review the change, then either approve it manually or add a scoped path/rule override in `.ironexit.json`.

---

## Contributing & Security

- Read [CONTRIBUTING.md](./CONTRIBUTING.md) before opening a PR (all features ship via branch + PR to `main`).
- Read [SECURITY.md](./SECURITY.md) for responsible vulnerability reporting.
- Track every release and PR in [CHANGELOG.md](./CHANGELOG.md).

## License

Licensed under the [Apache License 2.0](./LICENSE).
