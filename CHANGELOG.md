# Changelog

All notable changes to **`ai-mem`** ([https://aimem.tech](https://aimem.tech)) are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Claude Code memory importer:** Imports `~/.claude/projects/*/memory/*.md`, repo `CLAUDE.md` files, and the global `CLAUDE.md`. Also available as `ai-mem import-claude-code`.
- **Automatic import on daemon start** for Claude Code memory and `claude-mem`. Opt out with `--no-import`, `AI_MEM_NO_IMPORT=1`, or `autoImport` in `config.json`. If you installed an earlier version with `--no-import`, set this again: older versions didn't save that choice.

### Changed
- `.aimem.db` exports leave out Claude Code's private memory notes.
- The viewer now refreshes when another process changes the database, such as a CLI import or save.

### Fixed
- The viewer home page hid repositories whose memories were all older than the newest 100 overall, and undercounted the rest.
- Local repositories without a git remote were merged when they shared a folder name.

## [0.2.0] — 2026-12-10

### Added
- **Redesigned Live Viewer (`http://127.0.0.1:37888`):**
  - Warm architectural paper theme matching [aimem.tech](https://aimem.tech) (`Instrument Serif`, `IBM Plex Sans`, `JetBrains Mono`, 4-harness signal palette).
  - Repository-first landing directory showing per-repo cards with active branches, harnesses, latest goal preview, and chat/handoff counts.
  - Drill-down scrollable context card deck (`#/repo/<id>`) with sticky overlapping cards, depth scaling, flagship dark Live Handoff cards, inline narrative/facts expansion, `Deck | Grid` view toggle, and Quick Save target-repo selector.

## [0.1.0] — 2026-12-10

### Added
- **Cross-Harness Core Engine:** Unified SQLite WAL store (`~/.ai-mem/memory.db`), FTS5 BM25 + 256-dim local semantic vector hybrid RRF search, secret/`<private>` redactor, `.aimemignore`, and automatic staleness detection.
- **4 Native Harness Integrations:**
  - **Claude Code** (hooks + MCP + global settings merger)
  - **OpenAI Codex CLI** (`config.toml` MCP + `hooks.json` + Turn-1 fallback injection)
  - **Antigravity CLI (`agy`)** (root `hooks.json` + camelCase protojson + `PreInvocation` debouncing + async `transcriptPath` tailing)
  - **Pi (`pi`)** (native TypeScript extension `~/.pi/agent/extensions/ai-mem.ts` with lifecycle hooks, native `mem_*` tools via `ai-mem tool`, and `/handoff` & `/mem` TUI commands)
- **Live Handoff Cards & 3-Layer Progressive Disclosure MCP:** `mem_handoff`, `mem_search`, `mem_timeline`, `mem_get`, and `mem_save`.
- **Self-Updater & Non-Blocking Update Prompts:** `ai-mem update` (SHA-256 verified, Apple Silicon AMFI-safe install + codesign, plugin refresh, daemon restart), `ai-mem --version`, and cached update notices in SessionStart banners, `ai-mem doctor`, and the Live Viewer.
- **Distribution & Migration:** One-line cURL installer (`install.sh`), cross-platform GitHub Actions release workflow, macOS `launchd` service support, and idempotent `ai-mem import-claude-mem`.
