<div align="center">

# `ai-mem`

**One memory. Every harness.**

Local-first persistent memory engine and live handoff protocol shared across **Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI (`agy`)**, and **Pi (`pi`)**.

[![Website](https://img.shields.io/badge/website-aimem.tech-d95d39?style=flat-square)](https://aimem.tech)
[![Release](https://img.shields.io/github/v/release/shubhendugoswami29/ai-mem?style=flat-square&color=0e9f6e)](https://github.com/shubhendugoswami29/ai-mem/releases)
[![Release Workflow](https://img.shields.io/github/actions/workflow/status/shubhendugoswami29/ai-mem/release.yml?style=flat-square&label=build)](https://github.com/shubhendugoswami29/ai-mem/actions/workflows/release.yml)
[![License](https://img.shields.io/badge/license-Apache%202.0-1d4ed8?style=flat-square)](./LICENSE)

[Website & Docs](https://aimem.tech) · [Quick Start](#quick-start) · [Architecture](./docs/ARCHITECTURE.md) · [CLI Reference](#cli-reference) · [Contributing](./CONTRIBUTING.md)

</div>

---

## Why `ai-mem`?

Developers increasingly switch between AI coding CLIs mid-project—or mid-task—due to rate limits, model strengths, or editor workflows. Every time you switch, you lose architectural decisions, bugfix context, and active branch progress.

**`ai-mem`** solves this with a single compiled local binary and a unified SQLite store (`~/.ai-mem/memory.db`) that sits underneath all four harnesses:

- **One Core, Thin Native Adapters:** Zero duplicated business logic in harness plugins. Every harness invokes the same `ai-mem` binary (`ai-mem hook`, `ai-mem mcp`, `ai-mem tool`).
- **Live Handoff Cards:** Continuously updated per `(project, git_branch)` on every turn stop so the next harness immediately inherits your active goal, completed milestones, open blockers, active decisions, and touched files (~350–450 tokens).
- **3-Layer Progressive Disclosure:** Minimal 5-tool footprint (`mem_handoff`, `mem_search` → `mem_timeline` → `mem_get`, plus `mem_save`) prevents context-window bloat.
- **Zero-Key Day-1 Mode:** Works completely offline out of the box using a deterministic heuristic observer and 256-dim local semantic vectors fused with SQLite `FTS5` via Reciprocal Rank Fusion (RRF)—and auto-upgrades to Gemini Flash, OpenAI mini, Anthropic Haiku, or local Ollama when configured.
- **Privacy-First & Sandbox-Resilient:** Strips `<private>...</private>` blocks, redacts API keys/JWTs/PEMs/Bearer tokens, honors `.aimemignore`, and falls back cleanly from Unix Domain Socket → SQLite WAL → atomic inbox spool files.
- **Editorial Live Viewer (`http://127.0.0.1:37888`):** Real-time SSE web dashboard grouped by repository with scroll-driven context card decks, live handoff inspection, hybrid search, quick save, and a built-in **Export File Viewer** for inspecting and importing shared `.aimem.db` bundles.
- **Portable Repository Memory Sharing:** Export any repository's memory to a single self-contained SQLite file (`.aimem.db`) with per-repo export versioning (`v1`, `v2`, …), date/observation-ID coverage watermarks, `--since-last` incremental exports, read-only inspection, and confirmation-gated import into any target repository.
- **Self-Updating CLI:** Background release checks surface non-blocking update notices in SessionStart banners, `ai-mem doctor`, and the Live Viewer, with SHA-256 verified upgrades via `ai-mem update`.
- **Drop-in `claude-mem` Migration:** Idempotently migrate `~/.claude-mem/claude-mem.db` with preserved timestamps and automatic git-repo linking.

---

## Supported Harnesses

| Harness | Integration | Memory Tools | Context Injection |
| :--- | :--- | :--- | :--- |
| **Claude Code** | Native plugin + merged `~/.claude/settings.json` & `~/.claude.json` | Shared MCP (`ai-mem mcp`) | `SessionStart` `additionalContext` + `systemMessage` banner |
| **OpenAI Codex CLI** | Native plugin + `~/.codex/config.toml` & `~/.codex/hooks.json` | Shared MCP (`ai-mem mcp`) | `SessionStart` / Turn-1 `UserPromptSubmit` fallback |
| **Antigravity CLI (`agy`)** | Auto-discovered `~/.gemini/config/plugins/ai-mem/` | Shared MCP (`ai-mem mcp`) | Strict camelCase `injectSteps` + `user_markdown` + async transcript tailer |
| **Pi (`pi`)** | Native TypeScript extension `~/.pi/agent/extensions/ai-mem.ts` | Native `pi.registerTool()` via `ai-mem tool` + `/handoff` & `/mem` | `session_start` `ctx.ui.notify` + prompt-cache-stable `before_agent_start` |

Full protocol matrix and diagrams: **[docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md)** and **[aimem.tech](https://aimem.tech)**.

---

## Quick Start

### Option A: One-Line Installer (Recommended · macOS & Linux)

```bash
curl -fsSL https://raw.githubusercontent.com/shubhendugoswami29/ai-mem/main/install.sh | sh
```

Target specific harnesses only:

```bash
curl -fsSL https://raw.githubusercontent.com/shubhendugoswami29/ai-mem/main/install.sh | sh -s -- --codex --agy --pi
```

The installer downloads the prebuilt standalone binary (with SHA-256 checksum verification) or builds from source automatically, wires Antigravity, Claude Code, Codex CLI & Pi, starts the local background daemon (`launchd` on macOS), and runs `ai-mem doctor`.

Existing memory is imported automatically when the daemon starts, so it shows in the viewer before your first chat. See [Importing Existing Memory](#importing-existing-memory), or pass `--no-import` to turn it off.

### Option B: Build from Source

Requires [Bun](https://bun.sh) v1.1+:

```bash
git clone https://github.com/shubhendugoswami29/ai-mem.git
cd ai-mem
bun install
bun run build

# Install binary (removing the old binary first avoids Apple Silicon AMFI cache kills)
mkdir -p ~/.local/bin
rm -f ~/.local/bin/ai-mem && cp dist/ai-mem ~/.local/bin/ai-mem && chmod 755 ~/.local/bin/ai-mem
codesign --force -s - ~/.local/bin/ai-mem   # macOS only

# Wire all 4 harnesses and start the local daemon + Live Viewer
ai-mem install --all --binary ~/.local/bin/ai-mem
ai-mem daemon start
ai-mem doctor
```

---

## Live Viewer

When `ai-memd` is running, open **[http://127.0.0.1:37888](http://127.0.0.1:37888)** to browse your repositories and scroll through each repository's context card deck in real time over Server-Sent Events (SSE):

- **Home Directory:** Clean repository cards showing active branches, participating harnesses, latest goal preview, and chat/handoff counts.
- **Repository Context Deck:** Click any repository to scroll through its stacked context cards — flagship dark Live Handoff Card at the front, followed by harness-accented observation cards that expand inline to show full narratives and atomic facts.
- **Hybrid Search & Quick Save:** Filter by keyword, harness, or observation type, toggle `Deck | Grid` layouts, or pin a durable memory directly from the browser.
- **Share & Export File Viewer:** Click `↓ Export` on any repository card (with `Last export: vN · date` tracking) to download a portable `.aimem.db` SQLite bundle, or open `↑ Export Viewer / Import` to drag-and-drop any `.aimem.db` file, inspect its export version, date, covered-through watermark, handoffs, and observations read-only, pick a target repo, and confirm before importing.

---

## Importing Existing Memory

The daemon imports these by itself and refreshes any open viewer tab:

| Source | When | Notes |
| :--- | :--- | :--- |
| `~/.claude/projects/*/memory/*.md` | On start, then every 5 minutes | Claude Code's private notes per project. **Left out of `.aimem.db` exports.** |
| `CLAUDE.md`, `.claude/CLAUDE.md` in repos you've used with Claude Code | On start, then every 5 minutes | `CLAUDE.local.md` is not imported. |
| `~/.claude/CLAUDE.md` | On start, then every 5 minutes | Shown as its own "Claude Code (global)" card. |
| `~/.claude-mem/claude-mem.db` | On start | Keeps original timestamps. |

- Imports never modify the source files, and unchanged files are skipped.
- Editing a file replaces its imported memory. Deleting the file keeps the imported memory.
- A memory you delete in ai-mem stays deleted until its source file changes.
- Past Claude Code chat transcripts are not imported.

To turn this off, set `"autoImport": { "claudeMem": false, "claudeCode": false }` in `~/.ai-mem/config.json` and restart the daemon.

---

## CLI Reference

| Command | Description |
| :--- | :--- |
| `ai-mem install [--all\|--claude\|--codex\|--agy\|--pi] [--binary <path>] [--no-import]` | Install native plugins/extensions and wire global configs idempotently |
| `ai-mem daemon <start\|run\|stop\|status>` | Manage local IPC daemon (`~/.ai-mem/ai-memd.sock`), Streamable HTTP `/mcp`, and SSE viewer (`127.0.0.1:37888`) |
| `ai-mem service <install\|uninstall\|status> [--binary <path>]` | Install or remove the macOS `launchd` auto-start agent (`com.ai-mem.daemon`) |
| `ai-mem doctor` | Check SQLite WAL/FTS5 health, daemon status, version/updates, and all 4 harness integrations |
| `ai-mem update [--check] [--yes] [--version vX.Y.Z] [--force]` | Check GitHub Releases or self-update with SHA-256 verification, plugin refresh, and daemon restart |
| `ai-mem export [--cwd <dir>] [--project <id\|name>] [--branch <branch>] [--since-last] [--out <file>]` | Export a repository's memory to a portable versioned SQLite `.aimem.db` file with date & observation watermarks |
| `ai-mem import <file.aimem.db> [--cwd <dir>] [--project <id\|name>] [--inspect] [--yes]` | Inspect a `.aimem.db` export and import it into a target repository (always confirms interactively unless `--yes`) |
| `ai-mem import-claude-mem [--db <path>]` | Idempotently migrate observations and timestamps from `~/.claude-mem/claude-mem.db` |
| `ai-mem import-claude-code [--dir <path>]` | Import Claude Code's memory files and `CLAUDE.md` instructions (default `~/.claude`) |
| `ai-mem handoff [--cwd <dir>]` | Print the active Live Handoff Card and rendered `<ai-mem-context>` for the current repo/branch |
| `ai-mem search <query> [--harness <h>] [--all] [--limit N]` | Run hybrid FTS5 + semantic vector RRF search from your terminal |
| `ai-mem save --title "..." --narrative "..." [opts]` | Pin an architectural decision, bugfix, gotcha, or handoff note from the CLI |
| `ai-mem delete <id>` | Delete an observation from SQLite, FTS5, and vector embeddings |
| `ai-mem hook <claude-code\|codex-cli\|antigravity\|pi> [event]` | Protocol-translating lifecycle hook shim (stdin/stdout JSON) |
| `ai-mem mcp` | Start the shared JSON-RPC 2.0 stdio MCP server |
| `ai-mem tool <mem_handoff\|mem_search\|mem_timeline\|mem_get\|mem_save>` | Execute any progressive-disclosure memory tool via stdin JSON (used by Pi's native tools) |
| `ai-mem --version` | Print installed binary version and surface any cached update notice |

---

## Configuration & Privacy

Configuration lives at `~/.ai-mem/config.json` (auto-created on first run):

```json
{
  "httpPort": 37888,
  "observer": {
    "provider": "auto",
    "ollamaUrl": "http://127.0.0.1:11434",
    "batchWindowMs": 1500,
    "maxRawRetentionDays": 7
  },
  "embeddings": {
    "provider": "local-hash"
  },
  "handoff": {
    "maxTokens": 450,
    "recentObservationsLimit": 8
  },
  "autoImport": {
    "claudeMem": true,
    "claudeCode": true
  }
}
```

### Environment Variables

| Variable | Purpose |
| :--- | :--- |
| `AI_MEM_HOME` | Override data directory (default `~/.ai-mem`) |
| `AI_MEM_PORT` | Override local daemon/viewer HTTP port (default `37888`) |
| `AI_MEM_OBSERVER_PROVIDER` | `auto` \| `gemini` \| `openai` \| `anthropic` \| `ollama` \| `heuristic` |
| `AI_MEM_EMBEDDINGS_PROVIDER` | `local-hash` \| `ollama` \| `openai` \| `gemini` \| `none` |
| `AI_MEM_NO_IMPORT` | Set to `1` to disable automatic import of existing memory |
| `AI_MEM_NO_UPDATE_CHECK` | Set to `1` to disable background update checks and banners |

### Privacy Controls
- Wrap sensitive text in `<private>...</private>` to strip it before persistence or LLM compression.
- Add repo-specific exclusion patterns to `.aimemignore` (`.env*`, `*.pem`, `*.key`, `id_rsa*`, `id_ed25519*`, `credentials*`, and `secrets.*` are ignored by default).
- All data stays 100% local in `~/.ai-mem/memory.db` unless you explicitly configure a cloud LLM observer/embedding key.

---

## Contributing & Community

Contributions, bug reports, and new harness adapters are welcome!

- Read **[CONTRIBUTING.md](./CONTRIBUTING.md)** for local setup, package layout, and PR guidelines.
- Review our **[Code of Conduct](./CODE_OF_CONDUCT.md)** and **[Security Policy](./SECURITY.md)**.
- See **[CHANGELOG.md](./CHANGELOG.md)** for release history.
- Explore the interactive documentation and architecture walkthrough at **[https://aimem.tech](https://aimem.tech)**.

## License

Licensed under the [Apache License 2.0](./LICENSE).
