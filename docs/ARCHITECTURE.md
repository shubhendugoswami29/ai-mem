# `ai-mem` — Cross-Harness Persistent Memory Architecture

> [!NOTE]
> **Goal:** Give **Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI (`agy`)**, and **Pi (`pi`)** a single shared, local-first persistent memory engine inspired by `claude-mem`, so switching harnesses mid-project—or mid-task—preserves decisions, context, and live working state seamlessly.

---

## 1. Core Architectural Philosophy

Rather than maintaining three separate memory plugins that drift apart, `ai-mem` follows a **One Core, Three Thin Adapters** design:

1. **Zero Business Logic in Harness Plugins:** Each harness gets a tiny, native plugin manifest (`hooks.json`, MCP config, `AGENTS.md` rule, `SKILL.md`) that simply invokes one shared local CLI/daemon (`ai-mem`).
2. **Canonical Event & Tool Normalization:** Every harness speaks a slightly different hook dialect and uses different tool names (`Bash` vs `run_command` vs `shell`; `Edit` vs `apply_patch` vs `edit_file`). Adapters normalize everything into a single canonical event stream before storage.
3. **Two-Speed Memory (Long-Term + Live Handoff):**
   - **Long-Term Episodic Memory** (like `claude-mem`): Compressed observations, architectural decisions, bug fixes, and session summaries retrieved via 3-layer progressive disclosure MCP tools.
   - **Live Handoff Memory** (built specifically for harness switching): A continuously updated, ~300–500 token working-state card per `(project, git_branch)` capturing what the *last* harness was just doing 2 minutes ago.
4. **Fail-Open, Sub-50ms Hot Path:** Lifecycle hooks run synchronously on the agent loop (especially in Antigravity and Codex). Hooks only validate, normalize, and enqueue—never run LLM calls inline.
5. **Single-File Local Storage:** Everything lives in SQLite (`~/.ai-mem/memory.db`) with `FTS5` + embedded vector search (`sqlite-vec`), avoiding external database daemons like Chroma/Docker.
6. **Model- & Vendor-Agnostic Compression:** Background summarization works with whichever provider the user already has (Anthropic, OpenAI, Gemini, local Ollama) plus a deterministic zero-LLM heuristic fallback.

---

## 2. High-Level System Architecture

```mermaid
flowchart TB
    subgraph Harnesses["CLI Harnesses (Thin Native Plugins)"]
        CC["Claude Code<br/>.claude-plugin/ + hooks + MCP"]
        CX["OpenAI Codex CLI<br/>.codex-plugin/ + hooks + MCP"]
        AG["Antigravity CLI (agy)<br/>plugin.json + hooks.json + mcp_config.json"]
    end

    subgraph Shim["Layer 2: Unified Entrypoint (ai-mem binary)"]
        HK["ai-mem hook<br/>Protocol Adapter & Normalizer"]
        MCP["ai-mem mcp<br/>Shared MCP Server (Stdio / Streamable HTTP)"]
        CLI["ai-mem cli<br/>install / status / search / handoff / export"]
    end

    subgraph Daemon["Layer 3: Local Memory Daemon (ai-memd)"]
        API["Local IPC Server<br/>Unix Socket + 127.0.0.1:37888"]
        Q["WAL Ingestion Queue<br/>& Redaction / Dedup Filter"]
        TAIL["Async Transcript Tailer<br/>(Reads JSONL transcripts off hot path)"]
        OBS["Pluggable Observer<br/>LLM Compression + Heuristic Fallback"]
        HND["Live Handoff Synthesizer<br/>Per (Project, Branch) Rolling State"]
        UI["Optional Local Web UI<br/>SSE Live Stream Viewer"]
    end

    subgraph Storage["Layer 4: Unified Local Store (~/.ai-mem/)"]
        DB[("SQLite WAL (memory.db)<br/>Sessions, Observations, Handoffs")]
        FTS[("FTS5 Index<br/>BM25 Lexical & File Search")]
        VEC[("sqlite-vec Index<br/>Hybrid Semantic Search")]
    end

    CC -->|"stdin/stdout JSON"| HK
    CX -->|"stdin/stdout JSON"| HK
    AG -->|"camelCase protojson"| HK

    CC & CX & AG <-->|"MCP Tools (search/timeline/get/handoff/save)"| MCP

    HK -->|"Fire-and-forget IPC (<30ms) or Inbox Drop"| API
    MCP <-->|"Low-latency Query"| API
    CLI <--> API

    API --> Q
    Q --> TAIL
    Q --> OBS
    TAIL --> OBS
    OBS --> HND
    OBS --> DB
    HND --> DB
    DB --- FTS
    DB --- VEC
    API --> UI
```

---

## 3. Verified Harness Extension Matrix

A critical insight for cross-harness design is that **all three harnesses support lifecycle hooks, MCP servers, rules, and skills—but with sharp contract differences** that must be isolated inside the adapter layer:

| Capability | Claude Code | OpenAI Codex CLI | Antigravity CLI (`agy`) | Pi (`pi`) |
| :--- | :--- | :--- | :--- | :--- |
| **Plugin / Extension** | `.claude-plugin/plugin.json` | `.codex-plugin/plugin.json` | `plugin.json` (at plugin root) | `~/.pi/agent/extensions/ai-mem.ts` (TypeScript via `jiti`) |
| **Hooks Config** | `hooks/hooks.json` (`{"hooks": {...}}`) | `hooks/hooks.json` or `config.toml` (`{"hooks": {...}}`) | `hooks.json` at plugin root (named top-level keys) | `pi.on(...)` in `extensions/ai-mem.ts` |
| **Memory Tools** | `.mcp.json` (MCP stdio) | `mcp.json` / `config.toml` (MCP stdio) | `mcp_config.json` (MCP stdio/HTTP) | Native `pi.registerTool(...)` calling `ai-mem tool` (zero MCP bridge needed) |
| **Always-On Rules** | `CLAUDE.md` / plugin rules | `AGENTS.md` | `rules/AGENTS.md` (inside plugin) | `~/.pi/agent/AGENTS.md` |
| **Skills** | `skills/<name>/SKILL.md` | `skills/<name>/` | `skills/<name>/SKILL.md` | `~/.pi/agent/skills/<name>/SKILL.md` |
| **JSON Casing** | `snake_case` | `snake_case` | **Strict `camelCase` (protojson)** | TypeScript objects -> JSON stdin (`snake_case`) |
| **Session Startup Hook** | `SessionStart` | `SessionStart` | `SessionStart` (flat handler list) | `session_start` (`ctx.ui.notify` banner + context cache) |
| **Per-Turn User Prompt Hook** | `UserPromptSubmit` | `UserPromptSubmit` | `PreInvocation` (**must gate on `invocationNum == 0`**, reads `lastUserInput`) | `before_agent_start` (appends cached context to `systemPrompt`) |
| **Post-Tool Capture** | `PostToolUse` (includes tool output) | `PostToolUse` (includes `tool_response`) | `PostToolUse` (**no tool output in stdin**; includes `toolCall.id`, `args`, `stepIdx`, `transcriptPath`) | `tool_result` (includes `toolName`, `input`, `content`, `isError`) |
| **Turn / Loop End Hook** | `Stop`, `SessionEnd` | `Stop`, `SessionEnd` | `PostInvocation`, `Stop` (no separate `SessionEnd`; daemon uses idle flush) | `agent_end`, `session_shutdown` |
| **Context Injection Output** | `{"hookSpecificOutput": {"hookEventName": "...", "additionalContext": "..."}}` | `{"hookSpecificOutput": {"hookEventName": "...", "additionalContext": "..."}}` | `{"injectSteps": [{"systemMessage": {"systemMessage": "..."}}]}` | `return { systemPrompt: ... }` from `before_agent_start` |
| **Hook Execution Mode** | `command`, `http`, `prompt`, `mcp_tool` | `command` (trust-hashed) | `command` only (synchronous, fail-open on error) | In-process TS extension spawning `ai-mem hook pi` (non-blocking) |

> [!IMPORTANT]
> **Two Antigravity-Specific Gotchas Solved by This Design:**
> 1. **`PostToolUse` omits tool output:** Rather than losing tool results on Antigravity, the `PostToolUse` hook sends `{ conversationId, stepIdx, toolCall, transcriptPath }` to `ai-memd`, and the daemon's **Async Transcript Tailer** reads the corresponding result line from `transcriptPath` off the critical path.
> 2. **`PreInvocation` fires before *every* model call (not once per user prompt):** The Antigravity adapter checks `invocationNum === 0` before emitting a `turn.start` event or injecting turn-level memory reminders, preventing duplicate context injection across multi-tool turns.

---

## 4. Event Normalization & Data Flows

### 4.1 Canonical Lifecycle Events & Tool Verbs

Each adapter translates raw hook payloads into 5 canonical events:

| Canonical Event | Claude Code | Codex CLI | Antigravity CLI | Pi (`pi`) | Purpose |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `session.start` | `SessionStart` | `SessionStart` | `SessionStart` | `session_start` | Resolve `project_id` + `git_branch`; return **Layer 1 Context + Live Handoff Card**. |
| `turn.start` | `UserPromptSubmit` | `UserPromptSubmit` | `PreInvocation` (`invocationNum == 0`) | `before_agent_start` | Capture user intent; inject cached `<ai-mem-context>` into system prompt. |
| `tool.observed` | `PostToolUse` | `PostToolUse` | `PostToolUse` (+ async transcript read) | `tool_result` | Record normalized file/shell/search action into ingestion queue. |
| `turn.stop` | `Stop` | `Stop` | `Stop` (`!continuationActive`) | `agent_end` | Flush buffered turn events to Observer; update **Live Handoff Card** for the branch. |
| `session.end` | `SessionEnd` | `SessionEnd` | Daemon idle timeout (e.g., 15m) | `session_shutdown` | Generate final cross-harness session summary & compact raw queue rows. |

Raw tool names are normalized into canonical action verbs for unified filtering and deduplication:
- `file.read`: `Read`, `read_file`, `view_file`, `view_file_outline`
- `file.write`: `Edit`, `Write`, `MultiEdit`, `apply_patch`, `edit_file`, `write_file`
- `shell.exec`: `Bash`, `shell`, `run_command`
- `search.code`: `Grep`, `Glob`, `grep_search`, `find_by_name`
- `mcp.call`: any MCP tool (excluding `ai-mem`'s own `mem_*` tools to avoid feedback loops!)

### 4.2 Seamless Cross-Harness Switch Sequence

```mermaid
sequenceDiagram
    autonumber
    actor Dev as Developer
    participant CC as Claude Code
    participant Shim as ai-mem hook
    participant Daemon as ai-memd + SQLite
    participant AG as Antigravity CLI (agy)

    Dev->>CC: "Refactor auth middleware to RS256"
    CC->>Shim: PostToolUse (Edit src/auth.ts, Bash pytest)
    Shim->>Daemon: Enqueue tool.observed [source=claude-code] (<20ms)
    Shim-->>CC: {} (non-blocking)
    CC->>Shim: Stop (turn complete; 1 test still failing)
    Shim->>Daemon: Enqueue turn.stop
    Daemon->>Daemon: Observer compresses observations & updates Handoff Card (branch=feat/rs256)

    Note over Dev,AG: Developer hits rate limit or switches to Antigravity CLI

    Dev->>AG: Opens agy in same repo
    AG->>Shim: SessionStart (camelCase stdin)
    Shim->>Daemon: GET /context?project=...&branch=feat/rs256
    Daemon-->>Shim: Live Handoff Card + Top Recent Observations Index (~450 tokens)
    Shim-->>AG: injectSteps: [{ systemMessage: { systemMessage: "..." } }]

    Dev->>AG: "Finish the failing RS256 test"
    AG->>Daemon: MCP mem_get(ids=[obs_412]) (only if deep rationale needed)
    Daemon-->>AG: Full observation from Claude Code session
    AG->>Shim: PostToolUse + Stop [source=antigravity]
    Daemon->>Daemon: Updates shared Handoff Card (now ready for Codex CLI too!)
```

---

## 5. Solving the "Harness Switch" Problem: The Live Handoff Card

Standard `claude-mem` injects a compressed index of recent observations at `SessionStart`. That is great for long-term recall, but **switching harnesses mid-task** needs one extra primitive: a **Live Handoff Card**.

On every `turn.stop`, `ai-memd` updates a single structured record keyed by `(project_id, git_branch)`:

```markdown
<!-- Injected automatically at SessionStart (~350-500 tokens total) -->
<ai-mem-context project="acme/api" branch="feat/rs256">
  <handoff updated="2m ago" last_harness="claude-code">
    - Active Goal: Migrate JWT verification from HS256 to RS256 with JWKS rotation.
    - Completed: Updated `src/auth/verify.ts` and `src/auth/jwks.ts`; added key cache.
    - Open Blocker: `tests/auth.spec.ts:84` failing on expired-kid fallback path.
    - Active Decisions: Keep `HS256` fallback behind `ALLOW_LEGACY_JWT=1` until v2.4.
    - Recently Touched Files: `src/auth/verify.ts`, `src/auth/jwks.ts`, `tests/auth.spec.ts`
  </handoff>

  <recent-observations>
    | ID | When | Harness | Type | Summary |
    |---|---|---|---|---|
    | #412 | 3m ago | claude-code | decision | Chose RS256 + JWKS TTL=5m over static PEM |
    | #409 | 2h ago | codex-cli | bugfix | Fixed race in token refresh lock (`src/auth/lock.ts`) |
    | #401 | 1d ago | antigravity | gotcha | Integration tests require `REDIS_URL` unset for mock |
  </recent-observations>

  Use MCP tools (`mem_search` -> `mem_timeline` -> `mem_get`) for deeper details.
</ai-mem-context>
```

**Why this works across all 3 harnesses:**
- **Tiny token footprint** (~400 tokens injected once per session, zero ongoing bloat).
- **Explicit provenance** (`last_harness`, per-row `Harness` column) so the incoming agent knows *where* the work happened without getting confused about missing chat history.
- **Git-aware reconciliation:** At `SessionStart`, `ai-mem` checks `git rev-parse --abbrev-ref HEAD` and `git status --short` so the handoff card stays grounded in actual repo state (e.g., noting if files changed outside any agent).

---

## 6. Storage Schema & Hybrid Search Engine

All state lives in a single **SQLite 3** database (`~/.ai-mem/memory.db`) in **WAL mode** (`journal_mode=WAL`, `busy_timeout=5000`), supporting concurrent readers (3 active harnesses simultaneously!) and a single serialized writer (`ai-memd`).

```mermaid
erDiagram
    PROJECTS ||--o{ SESSIONS : owns
    PROJECTS ||--o{ HANDOFFS : tracks
    SESSIONS ||--o{ RAW_EVENTS : captures
    SESSIONS ||--o{ OBSERVATIONS : distills
    OBSERVATIONS ||--o{ OBSERVATION_FILES : references

    PROJECTS {
        text id PK "sha256(canonical_git_remote_or_root)"
        text name "Repo display name"
        text root_path "Primary canonical path"
        text git_remote "Normalized remote URL"
        datetime created_at
    }

    SESSIONS {
        text id PK "UUID"
        text project_id FK
        text harness "claude-code | codex-cli | antigravity"
        text external_session_id "Harness conversationId / session_id"
        text git_branch
        text model_name
        text summary "Session-end compressed summary"
        datetime started_at
        datetime ended_at
    }

    RAW_EVENTS {
        integer id PK
        text session_id FK
        text event_type "turn.start | tool.observed | turn.stop"
        text canonical_tool "file.read | file.write | shell.exec | ..."
        text payload_json "Redacted normalized payload"
        text status "pending | processed | skipped"
        datetime created_at
    }

    OBSERVATIONS {
        integer id PK
        text project_id FK
        text session_id FK
        text harness "Provenance tag"
        text git_branch
        text type "decision | bugfix | discovery | refactor | convention | gotcha"
        text title "Short index line (~10-15 words)"
        text narrative "Structured details (problem, choice, outcome)"
        text facts_json "Atomic bullet points"
        text concepts_json "Normalized tags"
        integer token_count "Precomputed for budget control"
        datetime created_at
    }

    OBSERVATION_FILES {
        integer observation_id FK
        text file_path "Repo-relative path"
        text action "read | modified | created | deleted"
    }

    HANDOFFS {
        text project_id PK
        text git_branch PK
        text last_harness
        text last_session_id
        text goal
        text completed_json
        text blockers_json
        text decisions_json
        text touched_files_json
        datetime updated_at
    }
```

### Hybrid Search Strategy (Zero External Services)

1. **Exact & Lexical Search (`FTS5`):** Virtual table indexing `title`, `narrative`, `facts_json`, `concepts_json`, and `file_path` with BM25 ranking. Instantly finds symbol names, error strings, and file paths.
2. **Semantic Search (`sqlite-vec`, Optional/Local):** Stores 384-d or 768-d embeddings directly in SQLite. Embeddings can be computed locally via an embedded ONNX model (e.g., `all-MiniLM-L6-v2` / `bge-small`) or Ollama, requiring **zero API keys** for retrieval.
3. **Reciprocal Rank Fusion (RRF) + Recency/Branch Boost:** Combines FTS5 rank + vector cosine similarity + mild boost for same `git_branch` and recency, returning compact Layer 1 results in `<15ms`.

---

## 7. Shared MCP Server & 3-Layer Progressive Disclosure

Every harness connects to the **exact same MCP server** (`ai-mem mcp`), keeping tool definitions minimal (~5 tools total) to protect the context window:

| Tool | Layer | Description | Typical Cost |
| :--- | :--- | :--- | :--- |
| `mem_handoff` | Layer 0 (Active State) | Returns the live working-state card for the current `(project, branch)`—ideal right after switching harnesses or branches. | ~300 tokens |
| `mem_search` | Layer 1 (Index) | Hybrid FTS5 + vector search returning compact rows (`id`, `when`, `harness`, `type`, `title`, `files`, `token_count`). Supports filters: `query`, `project`, `branch`, `harness`, `type`, `file`, `limit`. | ~50–80 tokens/item |
| `mem_timeline` | Layer 2 (Context) | Chronological window (`depth_before`, `depth_after`) around an observation `anchor` ID, unifying work across Claude, Codex, and Antigravity into one timeline. | ~200–400 tokens |
| `mem_get` | Layer 3 (Detail) | Fetches full structured `narrative` + `facts` for explicit observation `ids[]`. | ~400–800 tokens/item |
| `mem_save` | Explicit Write | Lets any agent (or user) explicitly pin an architectural decision, convention, or handoff note—works as a guaranteed fallback even if a harness's hooks are disabled. | ~50 tokens |

A shared, concise instruction block installed in each harness's plugin rules (`rules/AGENTS.md` / `CLAUDE.md`) teaches the agent the progressive disclosure protocol (`mem_search` → `mem_timeline` → `mem_get`) and when to call `mem_save` (e.g., after resolving a tricky bug or finalizing an architectural choice).

---

## 8. Privacy, Security & Sandbox Resilience

### 8.1 Privacy-First Ingestion Pipeline
Before any raw event is written to SQLite **or** sent to an LLM observer:
1. **`<private>...</private>` Stripping:** Any text wrapped in `<private>` tags is scrubbed immediately.
2. **Secret Redaction Filter:** High-precision regex + Shannon entropy scanner redacts API keys (`sk-*`, `ghp_*`, `AIza*`, AWS keys), Bearer tokens, JWTs, PEM blocks, and `.env` assignments (`KEY=value`).
3. **`.aimemignore` Support:** Respects repo-level `.aimemignore` (and ignores `.env*`, `*.pem`, `*.key`, `credentials*` by default).
4. **Loop Prevention:** Ignores all `ai-mem` MCP tool calls and internal hook scripts so the memory system never recursively observes itself.

### 8.2 Handling Sandboxed Harnesses
CLI harnesses often run shell hooks or agent commands inside OS sandboxes (e.g., macOS Seatbelt / Linux namespaces) that may block localhost TCP (`127.0.0.1:37888`):
- **Primary Transport:** Unix Domain Socket (`~/.ai-mem/ai-memd.sock`) — fast (~2ms) and avoids network port conflicts.
- **Fallback Transport 1 (Inbox Spool):** If a sandbox blocks UDS/TCP during a hook, `ai-mem hook` writes an atomic JSON drop-file to `~/.ai-mem/inbox/<timestamp>-<uuid>.json` (or appends to SQLite WAL directly), which `ai-memd` watches and drains.
- **Fallback Transport 2 (MCP Bridge):** Because MCP servers run as host-managed processes outside the tool execution sandbox, `ai-mem mcp` can always query/write to `~/.ai-mem/memory.db` directly and auto-wake `ai-memd` if needed.

### 8.3 Pluggable Observer (Compression) Providers
Configurable via `~/.ai-mem/config.toml`:

```toml
[storage]
path = "~/.ai-mem/memory.db"
embeddings = "local-onnx" # local-onnx | ollama | openai | none

[observer]
provider = "auto"         # auto | gemini | openai | anthropic | ollama | heuristic
# "auto" picks the cheapest fast model for whichever API key/CLI auth exists:
# gemini-2.5-flash-lite -> gpt-4.1-mini -> claude-haiku -> ollama -> heuristic
batch_window_ms = 2000
max_raw_retention_days = 7

[handoff]
max_tokens = 450
include_git_status = true
```

> [!TIP]
> **Why `heuristic` fallback matters:** Even with zero API keys configured (e.g., when authenticating harnesses solely via OAuth/subscriptions rather than raw API keys), a deterministic rule-based extractor still captures git commits, file edit clusters, test failures/passes, and explicit `mem_save` notes—so `ai-mem` works out of the box on Day 1!

---

## 9. Tech Stack & Repository Layout

### Tech Stack Trade-Offs

| Option | Hook Cold-Start | SQLite + `sqlite-vec` | Ecosystem / Packaging | Verdict |
| :--- | :--- | :--- | :--- | :--- |
| **TypeScript + Bun (compiled single binary via `bun build --compile`)** | ~15–25ms | Native `bun:sqlite` + `sqlite-vec` | Official `@modelcontextprotocol/sdk`, fast iteration, shared JSON/TS types, easy React/HTML viewer | **Recommended (Best speed-to-ship + native binary)** |
| **Rust (single static binary)** | ~3–5ms | `rusqlite` + `sqlite-vec` (bundled C) | `rmcp` SDK, tiny memory footprint (~10MB daemon), zero runtime deps | **Strong Alternative (Best runtime footprint)** |
| **Node.js / Python** | ~120–300ms | `better-sqlite3` / `sqlite3` | Easy scripting, but noticeable latency on synchronous `PostToolUse` hooks | Avoid for hot-path hook shim |

### Proposed Monorepo Structure (`/Users/Shubhendu/Documents/ai-mem`)

```text
ai-mem/
├── packages/
│   ├── core/                     # Canonical types, SQLite store, FTS5 + vector search, redactor
│   ├── daemon/                   # ai-memd IPC server, WAL queue, transcript tailer, Observer, Handoff
│   ├── mcp/                      # Shared MCP server (mem_handoff, mem_search, mem_timeline, mem_get, mem_save)
│   ├── adapters/                 # Pure protocol translators (stdin -> canonical -> stdout)
│   │   ├── claude-code.ts        # Claude Code snake_case + additionalContext
│   │   ├── codex-cli.ts          # Codex CLI snake_case + additionalContext
│   │   └── antigravity.ts        # Antigravity camelCase protojson + invocationNum gating + transcript pointer
│   ├── cli/                      # `ai-mem` entrypoint (`hook`, `mcp`, `daemon`, `install`, `status`, `handoff`)
│   └── viewer/                   # Optional lightweight local web UI (SSE timeline across all 3 harnesses)
├── plugins/                      # Distributable native plugin bundles (thin shells calling `ai-mem`)
│   ├── claude-code/
│   │   ├── .claude-plugin/plugin.json
│   │   ├── hooks/hooks.json
│   │   ├── .mcp.json
│   │   ├── CLAUDE.md
│   │   └── skills/memory-workflow/SKILL.md
│   ├── codex-cli/
│   │   ├── .codex-plugin/plugin.json
│   │   ├── hooks/hooks.json
│   │   ├── mcp.json
│   │   ├── AGENTS.md
│   │   └── skills/memory-workflow/SKILL.md
│   └── antigravity/
│       ├── plugin.json
│       ├── hooks.json            # Root-level hooks.json (required by Antigravity native plugins!)
│       ├── mcp_config.json
│       ├── rules/AGENTS.md
│       └── skills/memory-workflow/SKILL.md
└── docs/
    └── ARCHITECTURE.md
```

---

## 10. Phased Implementation Roadmap

### Phase 1: Core Store, MCP Server & Handoff MVP
- Set up monorepo & SQLite WAL schema (`projects`, `sessions`, `raw_events`, `observations`, `handoffs`) + `FTS5` search.
- Build the shared MCP server (`mem_handoff`, `mem_search`, `mem_timeline`, `mem_get`, `mem_save`).
- Build the privacy redactor and canonical git-root `project_id` resolver.
- **Outcome:** Immediate cross-harness memory sharing via MCP + explicit saves across all 3 CLIs.

### Phase 2: Daemon (`ai-memd`) & All 3 Hook Adapters
- Build `ai-memd` with Unix socket IPC, inbox drop-file fallback, and async ingestion queue.
- Implement the 3 protocol adapters (`claude-code`, `codex-cli`, `antigravity`) including Antigravity's `PreInvocation` debouncing and async `transcriptPath` tailing.
- Implement the **Heuristic Observer** + **Live Handoff Synthesizer** (works out of the box with zero API keys).
- Build `ai-mem install --all` to wire up native plugins for Claude Code, Codex CLI, and Antigravity CLI (`~/.gemini/config/plugins/ai-mem/`).
- **Outcome:** Automatic background capture & zero-friction `SessionStart` handoff injection across all 3 harnesses.

### Phase 3: LLM Compression & Hybrid Semantic Search
- Add pluggable LLM Observer providers (Gemini Flash / OpenAI mini / Anthropic Haiku / Ollama) for rich semantic observation compression.
- Add `sqlite-vec` + local ONNX embeddings for hybrid RRF search.
- Add conflict/staleness detection (e.g., flagging old observations whose referenced files were heavily refactored).

### Phase 4: Local Viewer UI & Developer Ergonomics
- Add lightweight SSE Web Viewer (`http://127.0.0.1:37888`) showing a color-coded cross-harness memory timeline (`Claude` / `Codex` / `Antigravity`), handoff inspector, search tester, and manual observation pruning/editing.
- Add `ai-mem doctor` diagnostic CLI to verify hooks, MCP connectivity, and database health across all 3 harnesses.
