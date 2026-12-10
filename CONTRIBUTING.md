# Contributing to `ai-mem`

Thank you for your interest in contributing to **`ai-mem`** ([https://aimem.tech](https://aimem.tech))!

## Development Setup

### Prerequisites
- [Bun](https://bun.sh) v1.1+
- Git (SHA-256 supported; Git 2.34+)

### Clone & Run Tests

```bash
git clone https://github.com/shubhendugoswami29/ai-mem.git
cd ai-mem
bun install
bun test
bun run build
```

## Monorepo Layout

```text
packages/
  core/       Canonical types, SQLite WAL store, FTS5 + vector RRF search, redactor, updater
  adapters/   Pure protocol translators (claude-code, codex-cli, antigravity, pi)
  daemon/     Local IPC daemon (Unix socket + HTTP/SSE), transcript tailer, Observer, Handoff synthesizer
  mcp/        Shared JSON-RPC 2.0 MCP server (stdio + Streamable HTTP)
  viewer/     Local SSE Web Viewer (editorial paper theme + scrollable repo context decks)
  cli/        Unified `ai-mem` binary entrypoint, installer, doctor, self-updater, claude-mem importer
plugins/      Distributable native plugin & extension bundles
tests/        Unit and end-to-end cross-harness test suites
docs/         System architecture documentation
```

## Design Principles

1. **Keep the hook hot path under 50ms and fail-open:** Never add synchronous network requests, LLM calls, or full working-tree scans inside `ai-mem hook`.
2. **One core, thin adapters:** Harness-specific quirks belong strictly inside `packages/adapters/src/<harness>.ts` and `packages/cli/src/templates.ts`.
3. **Privacy first:** Any new ingestion path must pass through `@ai-mem/core`'s redactor (`redactText` / `redactObject`) and `.aimemignore` checks.
4. **Zero external DB servers:** Keep all persistence inside the single SQLite WAL file (`~/.ai-mem/memory.db`).

## Adding a New Harness Adapter

1. Add the harness identifier to `HarnessName` in `packages/core/src/types.ts` and `shortHarness` in `packages/core/src/store.ts`.
2. Add any new raw tool names to `packages/adapters/src/normalize.ts`.
3. Implement `packages/adapters/src/<harness>.ts` and register it in `packages/adapters/src/index.ts`.
4. Add plugin/extension templates in `packages/cli/src/templates.ts`, global wiring + `doctor` checks in `packages/cli/src/install.ts`, and CLI flags in `packages/cli/src/index.ts` and `install.sh`.
5. Update `packages/mcp/src/tools.ts` (`harness` enum) and `packages/viewer/src/index.ts` (signal badge & filter).
6. Add unit and cross-harness relay tests in `tests/adapters.test.ts` and `tests/e2e-handoff.test.ts`.

## Submitting a Pull Request

1. Fork the repository and create a feature branch from `main` (e.g., `feat/my-feature` or `fix/my-bug`).
2. Ensure `bun test` and `bun run build` pass cleanly.
3. Keep commits focused with clear messages (Conventional Commits style preferred: `feat:`, `fix:`, `docs:`, `chore:`).
4. Open a Pull Request describing the motivation, changes, and how you tested them.
