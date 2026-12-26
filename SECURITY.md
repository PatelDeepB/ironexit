# Security Policy

## Reporting a Vulnerability

If you discover a bypass, false negative on a critical trust-handoff vector, command injection risk, or secret-masking leak in `ironexit`, please do not open a public issue with exploit details.

Instead, use GitHub Private Vulnerability Reporting on `PatelDeepB/ironexit` or email the maintainer privately with:
- Affected version or commit SHA
- Minimal reproduction steps
- Expected vs. actual verdict

## Security Design Guarantees

- **Zero runtime dependencies:** reduces supply-chain attack surface.
- **Zero shell interpolation:** external commands (`git`, test runners) use argument arrays via `execFileSync` with explicit timeouts.
- **Secret masking:** secret-detection findings never print raw secret material to terminal, JSON, or SARIF output.
- **Honest scope:** `ironexit` is a deterministic exit airlock and diff integrity gate. It does not replace OS-level sandboxing, microVMs, or manual review of approved high-risk changes.
