# `ai-mem` — Cross-Harness Persistent Memory

A single, local-first persistent memory engine shared across **Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI (`agy`)**, and **Pi (`pi`)**.

Switch harnesses mid-project or mid-task without losing architectural decisions, bugfix context, or active working state.

## Architecture

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md) for the full design.

- **One Core, Four Thin Adapters:** Native plugins & extensions for Claude Code, Codex CLI, Antigravity, and Pi all invoke a single `ai-mem` binary (`ai-mem hook`, `ai-mem mcp`, `ai-mem tool`).
- **Unified SQLite Store (`~/.ai-mem/memory.db`):** WAL mode + FTS5 BM25 search, zero external DB servers required.
- **Live Handoff Cards:** Continuously updated per `(project, git_branch)` on every turn stop so the next harness immediately inherits your active goal, completed milestones, open blockers, decisions, and touched files.
- **3-Layer Progressive Disclosure MCP Tools:** `mem_handoff`, `mem_search` → `mem_timeline` → `mem_get`, plus `mem_save`.
- **Pluggable Observer:** Auto-uses Gemini Flash / OpenAI mini / Anthropic Haiku / Ollama when available, and includes a zero-LLM deterministic heuristic extractor that works offline out of the box.
- **Local SSE Web Viewer:** Real-time timeline at `http://127.0.0.1:37888` when running `ai-mem daemon start`.

## Quick Start

### Option A: One-Line Installer (Recommended)

```bash
curl -fsSL https://raw.githubusercontent.com/shubhendugoswami29/ai-mem/main/install.sh | sh
```

Install for specific harnesses only:
```bash
curl -fsSL https://raw.githubusercontent.com/shubhendugoswami29/ai-mem/main/install.sh | sh -s -- --codex --agy --pi
```

> The installer downloads the prebuilt standalone binary (with SHA-256 verification) or builds from source automatically, wires Antigravity, Claude Code, Codex CLI & Pi, imports `~/.claude-mem/claude-mem.db` if present, starts the background daemon (`launchd` on macOS), and runs `ai-mem doctor`.

### Option B: Build from Source

```bash
# 1. Build standalone native binary
bun run build

# 2. Install into PATH (remove old binary first on Apple Silicon to avoid AMFI code-signature cache kills)
rm -f ~/.local/bin/ai-mem && cp dist/ai-mem ~/.local/bin/ai-mem && codesign --force -s - ~/.local/bin/ai-mem

# 3. Install native plugins/extensions for Antigravity, Claude Code, Codex CLI, and Pi
ai-mem install --all --binary ~/.local/bin/ai-mem

# 4. Start the local daemon + Web Viewer (or `ai-mem service install` on macOS)
ai-mem daemon start

# 5. Verify installation
ai-mem doctor
```

## Commands

- `ai-mem hook <claude-code|codex-cli|antigravity|pi> [event]` — Lifecycle hook shim
- `ai-mem mcp` — Shared stdio MCP server
- `ai-mem tool <mem_handoff|mem_search|mem_timeline|mem_get|mem_save>` — Execute a memory tool via stdin JSON (used by Pi's native extension)
- `ai-mem daemon <start|run|stop|status>` — Local daemon + SSE viewer (`http://127.0.0.1:37888`)
- `ai-mem service <install|uninstall|status> [--binary <path>]` — macOS `launchd` auto-start agent
- `ai-mem install [--all|--claude|--codex|--agy|--pi] [--binary <path>]` — Install native plugin bundles & Pi extension
- `ai-mem update [--check] [--yes] [--version vX.Y.Z] [--force]` — Check for updates or self-update binary (SHA-256 verified + auto-refreshes plugins & daemon; set `AI_MEM_NO_UPDATE_CHECK=1` to mute update prompts)
- `ai-mem import-claude-mem [--db <path>]` — Idempotently migrate `~/.claude-mem/claude-mem.db`
- `ai-mem doctor` — Health check across database, daemon, version/updates, and all 4 harnesses
- `ai-mem --version` — Print installed version and cached update notice
- `ai-mem handoff` — Inspect the live handoff context for the current repo/branch
- `ai-mem search <query>` — Hybrid vector + FTS5 search from your terminal
- `ai-mem save --title "..." --narrative "..."` — Pin a memory from your terminal
- `ai-mem delete <id>` — Delete an observation by ID
