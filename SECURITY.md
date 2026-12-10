# Security Policy

## Supported Versions

Security fixes are released on the latest minor version of `ai-mem` via GitHub Releases (`ai-mem update`).

| Version | Supported |
| :--- | :--- |
| `0.2.x` | Yes |
| `< 0.2.0` | Upgrade via `ai-mem update` |

## Built-in Security & Privacy Guarantees

- **Local-first storage:** All memory records stay on your machine at `~/.ai-mem/memory.db` (loopback-only daemon on `127.0.0.1:37888` + local Unix socket `~/.ai-mem/ai-memd.sock`).
- **Pre-persistence redaction:** `<private>...</private>` blocks, PEM private keys, JWTs, Bearer tokens, cloud/API keys (`sk-*`, `AIza*`, `ghp_*`, `AKIA*`, `xox*`), and `.env`-style secret assignments are scrubbed before writing to SQLite or sending to an optional LLM observer.
- **Sensitive path exclusions:** `.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `credentials*`, and `secrets.*` are ignored by default, plus repo-level `.aimemignore`.
- **Integrity-verified updates:** Both `install.sh` and `ai-mem update` verify downloaded release binaries against published SHA-256 `checksums.txt`.

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Instead, report security issues privately via:
- **GitHub Security Advisories:** https://github.com/shubhendugoswami29/ai-mem/security/advisories/new
- **Email:** `shubhendugoswami29@gmail.com`

Include steps to reproduce, affected version (`ai-mem --version`), and impact. You can expect an initial response within 72 hours.
