# Contributing to IronExit

Thank you for helping harden AI coding agent workflows.

## Workflow Rules

1. Never commit directly to `main`. Create a feature branch (`feat/...`, `fix/...`, `docs/...`, `test/...`).
2. Keep pull requests focused and small (ideally under 400 lines changed).
3. Use Conventional Commits: `type(scope): short description`.
4. Add unit or integration tests for every new rule or bug fix (Arrange -> Act -> Assert).
5. Update `CHANGELOG.md` with every meaningful change.
6. Keep runtime dependencies at zero.

## Local Verification

```bash
npm ci
npm run build
npm test
```

## Adding a Detection Rule

Every rule must include:
- A unique ID (for example `TH-001`, `SEC-001`, `DEP-001`, `RH-001`).
- At least one attack test (must fire) and one benign test (must not false-positive).
- Clear remediation text explaining why it fired and how to approve safely if intentional.
- Zero raw secret values emitted in messages or snippets.
