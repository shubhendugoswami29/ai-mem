(() => {
  // ---------------------------------------------------------------------------
  // 1. Interactive 3-Harness Relay Simulator
  // ---------------------------------------------------------------------------
  const RELAY_STEPS = [
    {
      badge: "PostToolUse + Stop",
      caption:
        'Claude Code edits <code>src/auth/verify.ts</code>, hits a failing test, and stops. <code>ai-memd</code> distills observation <code>#412</code> and updates the branch Live Handoff Card.',
      leftLabel: "CLAUDE CODE HOOK → NORMALIZED EVENT",
      leftCode: `{
  "eventType": "tool.observed",
  "harness": "claude-code",
  "canonicalTool": "shell.exec",
  "toolArgs": { "command": "bun test tests/auth.spec.ts" },
  "toolError": "exit status 1",
  "files": [{ "path": "src/auth/verify.ts", "action": "modified" }]
}`,
      rightLabel: "UPDATED LIVE HANDOFF CARD (feat/rs256)",
      rightCode: `<handoff updated="just now" last_harness="claude-code">
  - Active Goal: Migrate JWT verification from HS256 to RS256
  - Completed: Updated src/auth/verify.ts
  - Open Blockers: Failing \`bun test tests/auth.spec.ts\`
  - Touched Files: src/auth/verify.ts, tests/auth.spec.ts
</handoff>`,
    },
    {
      badge: "SessionStart + Transcript Tail",
      caption:
        'Developer switches to <strong>Antigravity CLI</strong>. <code>SessionStart</code> injects Claude\'s handoff via strict camelCase <code>injectSteps</code> + inline <code>user_markdown</code>; Antigravity fixes the test and clears the blocker via async <code>transcriptPath</code> tailing.',
      leftLabel: "ANTIGRAVITY SESSIONSTART STDOUT (PROTOJSON)",
      leftCode: `{
  "injectSteps": [{
    "systemMessage": {
      "systemMessage": "<ai-mem-context project=\\"acme/api\\">...</ai-mem-context>",
      "metadata": {
        "user_markdown": "🧠 ai-mem · acme/api (feat/rs256) · 8 obs\\nHandoff (claude-code): Failing bun test tests/auth.spec.ts"
      }
    }
  }]
}`,
      rightLabel: "UPDATED HANDOFF AFTER ANTIGRAVITY FIX",
      rightCode: `<handoff updated="1m ago" last_harness="antigravity">
  - Active Goal: Fix expired kid fallback in auth tests
  - Completed: Updated tests/auth.spec.ts; Passed \`bun test\`
  - Open Blockers: (none — cleared!)
  - Touched Files: tests/auth.spec.ts, src/auth/verify.ts
</handoff>`,
    },
    {
      badge: "Turn-1 UserPromptSubmit + MCP",
      caption:
        'Developer opens <strong>OpenAI Codex CLI</strong> and sends a prompt. Turn-1 <code>UserPromptSubmit</code> delivers the cleared handoff banner + context, and Codex queries <code>mem_timeline</code> across all three harnesses.',
      leftLabel: "CODEX CLI TURN-1 STDOUT",
      leftCode: `{
  "systemMessage": "🧠 ai-mem · acme/api (feat/rs256) · 8 observations loaded (~340 tokens)\\n...",
  "hookSpecificOutput": {
    "hookEventName": "UserPromptSubmit",
    "additionalContext": "<ai-mem-context project=\\"acme/api\\" branch=\\"feat/rs256\\">..."
  }
}`,
      rightLabel: "UNIFIED MCP TIMELINE (mem_timeline)",
      rightCode: `[
  { "id": 412, "harness": "claude-code", "type": "bugfix",   "title": "Migrate JWT verify.ts to RS256" },
  { "id": 413, "harness": "antigravity", "type": "bugfix",   "title": "Fix expired kid fallback in auth tests" },
  { "id": 414, "harness": "codex-cli",   "type": "decision", "title": "Keep HS256 behind ALLOW_LEGACY_JWT=1" }
]`,
    },
  ];

  let activeRelay = 0;
  let relayTimer = null;

  const relayTabs = document.querySelectorAll("[data-relay]");
  const relayPlayBtn = document.getElementById("relayPlayBtn");
  const relayEventBadge = document.getElementById("relayEventBadge");
  const relayCaption = document.getElementById("relayCaption");
  const relayLeftLabel = document.getElementById("relayLeftLabel");
  const relayLeftCode = document.getElementById("relayLeftCode");
  const relayRightLabel = document.getElementById("relayRightLabel");
  const relayRightCode = document.getElementById("relayRightCode");
  const relayCounter = document.getElementById("relayCounter");

  function renderRelay(idx) {
    activeRelay = idx;
    const step = RELAY_STEPS[idx];
    if (!step) return;
    relayTabs.forEach((btn) => {
      const isMatch = Number(btn.getAttribute("data-relay")) === idx;
      btn.classList.toggle("active", isMatch);
      btn.setAttribute("aria-selected", String(isMatch));
    });
    relayEventBadge.textContent = step.badge;
    relayCaption.innerHTML = step.caption;
    relayLeftLabel.textContent = step.leftLabel;
    relayLeftCode.textContent = step.leftCode;
    relayRightLabel.textContent = step.rightLabel;
    relayRightCode.textContent = step.rightCode;
    relayCounter.textContent = `Step ${idx + 1} / ${RELAY_STEPS.length}`;
  }

  relayTabs.forEach((btn) => {
    btn.addEventListener("click", () => {
      stopRelayAuto();
      renderRelay(Number(btn.getAttribute("data-relay")));
    });
  });

  function stopRelayAuto() {
    if (relayTimer) {
      clearInterval(relayTimer);
      relayTimer = null;
      relayPlayBtn.textContent = "▶ Play Relay";
    }
  }

  relayPlayBtn?.addEventListener("click", () => {
    if (relayTimer) {
      stopRelayAuto();
      return;
    }
    relayPlayBtn.textContent = "■ Stop";
    renderRelay((activeRelay + 1) % RELAY_STEPS.length);
    relayTimer = setInterval(() => {
      renderRelay((activeRelay + 1) % RELAY_STEPS.length);
    }, 4200);
  });

  renderRelay(0);

  // ---------------------------------------------------------------------------
  // 2. Installation Tabs
  // ---------------------------------------------------------------------------
  const installTabBtns = document.querySelectorAll("[data-install-tab]");
  const installPanels = document.querySelectorAll("[data-install-panel]");

  installTabBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      const key = btn.getAttribute("data-install-tab");
      installTabBtns.forEach((b) => {
        const on = b === btn;
        b.classList.toggle("active", on);
        b.setAttribute("aria-selected", String(on));
      });
      installPanels.forEach((p) => {
        p.classList.toggle("active", p.getAttribute("data-install-panel") === key);
      });
    });
  });

  // ---------------------------------------------------------------------------
  // 3. Interactive 4-Layer Architecture Explorer
  // ---------------------------------------------------------------------------
  const ARCH_LAYERS = {
    1: {
      kicker: "LAYER 01 · NATIVE HARNESS PLUGINS",
      budget: "0ms logic overhead",
      title: "Thin Native Harness Plugins",
      desc: "Each CLI harness gets a minimal native integration that delegates 100% of execution to the single local `ai-mem` binary. Zero duplicated compression, storage, or search logic across plugins.",
      files: [
        "plugins/antigravity/{plugin.json, hooks.json, mcp_config.json, rules/AGENTS.md}",
        "plugins/claude-code/{.claude-plugin/plugin.json, hooks/hooks.json, .mcp.json}",
        "plugins/codex-cli/{.codex-plugin/plugin.json, hooks/hooks.json, mcp.json}",
        "packages/cli/src/install.ts (idempotent global config merger for Codex & Claude)",
      ],
      points: [
        "Antigravity auto-discovers ~/.gemini/config/plugins/ai-mem/ without touching config.json.",
        "Codex CLI gets [mcp_servers.ai-mem] in ~/.codex/config.toml plus ~/.codex/hooks.json & ~/.codex/AGENTS.md.",
        "Claude Code gets non-destructively merged hooks in ~/.claude/settings.json and user MCP in ~/.claude.json.",
      ],
    },
    2: {
      kicker: "LAYER 02 · PROTOCOL NORMALIZATION & MCP",
      budget: "< 30ms hook path",
      title: "Protocol Adapters & Shared MCP Server",
      desc: "Pure protocol translators isolate every harness quirk—camelCase protojson vs snake_case, PreInvocation debouncing, apply_patch file parsing, and Codex Turn-1 fallback injection—while exposing one shared JSON-RPC 2.0 MCP server.",
      files: [
        "packages/adapters/src/antigravity.ts",
        "packages/adapters/src/claude-code.ts",
        "packages/adapters/src/codex-cli.ts",
        "packages/adapters/src/normalize.ts",
        "packages/mcp/src/{server.ts, tools.ts}",
      ],
      points: [
        "Maps raw tool names (Edit/apply_patch/edit_file, Bash/shell/run_command) into 6 canonical tool verbs.",
        "Ignores ai-mem's own mem_* MCP calls to prevent recursive self-observation loops.",
        "Always fails open with {} on malformed input or timeouts so a hook never stalls your terminal.",
      ],
    },
    3: {
      kicker: "LAYER 03 · LOCAL MEMORY DAEMON (ai-memd)",
      budget: "Async off-hot-path",
      title: "Daemon, Transcript Tailer, Observer & SSE Viewer",
      desc: "A resident local daemon listening on Unix Domain Socket (~/.ai-mem/ai-memd.sock) and loopback HTTP (127.0.0.1:37888). Handles asynchronous observation compression, Antigravity JSONL transcript enrichment, rolling Live Handoff Cards, and the live Web Viewer.",
      files: [
        "packages/daemon/src/server.ts (UDS + HTTP + SSE + Streamable HTTP /mcp)",
        "packages/daemon/src/engine.ts (ingestion, flush, inbox drain)",
        "packages/daemon/src/observer.ts (Auto LLM + deterministic heuristic fallback)",
        "packages/daemon/src/transcript-tailer.ts (incremental byte-offset JSONL reader)",
        "packages/viewer/src/index.ts (real-time SSE dashboard)",
      ],
      points: [
        "Enriches Antigravity PostToolUse events off the critical path by tailing transcriptPath byte offsets.",
        "Synthesizes one rolling Live Handoff Card per (project_id, git_branch) on every turn stop.",
        "Falls back cleanly to direct SQLite WAL writes or monotonic ~/.ai-mem/inbox/*.json drop-files inside strict OS sandboxes.",
      ],
    },
    4: {
      kicker: "LAYER 04 · UNIFIED LOCAL STORAGE",
      budget: "< 15ms hybrid search",
      title: "SQLite WAL + FTS5 + Semantic Vector RRF",
      desc: "All projects, sessions, raw event queues, compressed observations, embeddings, and handoffs live in a single zero-dependency SQLite 3 WAL database at ~/.ai-mem/memory.db.",
      files: [
        "packages/core/src/store.ts (WAL schema, FTS5 BM25, RRF ranking, staleness)",
        "packages/core/src/embeddings.ts (256-dim local semantic vector + Ollama/OpenAI/Gemini)",
        "packages/core/src/project.ts (canonical git-remote project ID & auto-linking)",
        "packages/core/src/redactor.ts (<private> tags, API keys, JWTs, .aimemignore)",
      ],
      points: [
        "Canonical project IDs normalize SSH & HTTPS git remotes so worktrees and subdirectories share one namespace.",
        "Auto-links imported basename-only claude-mem projects (e.g. pyxis) to live git repos on first touch.",
        "Flags observations whose referenced files changed on disk afterward with stale: true.",
      ],
    },
  };

  const layerBtns = document.querySelectorAll("[data-layer]");
  const inspKicker = document.getElementById("inspKicker");
  const inspBudget = document.getElementById("inspBudget");
  const inspTitle = document.getElementById("inspTitle");
  const inspDesc = document.getElementById("inspDesc");
  const inspFiles = document.getElementById("inspFiles");
  const inspPoints = document.getElementById("inspPoints");

  function renderLayer(id) {
    const data = ARCH_LAYERS[id];
    if (!data) return;
    layerBtns.forEach((b) => b.classList.toggle("active", b.getAttribute("data-layer") === String(id)));
    inspKicker.textContent = data.kicker;
    inspBudget.textContent = data.budget;
    inspTitle.textContent = data.title;
    inspDesc.textContent = data.desc;
    inspFiles.innerHTML = data.files.map((f) => `<li>${f}</li>`).join("");
    inspPoints.innerHTML = data.points.map((p) => `<li>${p}</li>`).join("");
  }

  layerBtns.forEach((b) => {
    b.addEventListener("click", () => renderLayer(b.getAttribute("data-layer")));
  });
  renderLayer(1);

  // ---------------------------------------------------------------------------
  // 4. MCP Progressive Disclosure Tool Explorer
  // ---------------------------------------------------------------------------
  const MCP_DOCS = {
    mem_handoff: {
      badge: "LAYER 0 · ACTIVE WORKING STATE",
      tokens: "~300 tokens",
      desc: "Returns the live working-state handoff card for the current (project, git_branch), including the last harness that touched the repo, active goal, completed milestones, open blockers, active decisions, and current dirty git files.",
      call: `{
  "name": "mem_handoff",
  "arguments": {
    "cwd": "/Users/dev/acme/api"
  }
}`,
      resp: `{
  "project": "acme/api",
  "currentBranch": "feat/rs256",
  "handoff": {
    "lastHarness": "claude-code",
    "goal": "Migrate JWT verification to RS256",
    "completed": ["Updated src/auth/verify.ts"],
    "blockers": ["tests/auth.spec.ts:84 failing"],
    "decisions": ["Keep ALLOW_LEGACY_JWT=1 until v2.4"],
    "touchedFiles": ["src/auth/verify.ts"]
  }
}`,
    },
    mem_search: {
      badge: "LAYER 1 · COMPACT INDEX DISCOVERY",
      tokens: "~50–80 tokens / row",
      desc: "Runs hybrid FTS5 BM25 + semantic vector Reciprocal Rank Fusion search across Claude Code, Codex CLI, and Antigravity memories. Returns compact index rows with observation IDs and automatic staleness flags.",
      call: `{
  "name": "mem_search",
  "arguments": {
    "query": "authentication JWKS cache",
    "harness": "claude-code",
    "limit": 8
  }
}`,
      resp: `{
  "count": 2,
  "hint": "Use mem_timeline(anchor=<id>) or mem_get(ids=[...])",
  "results": [
    {
      "id": 412,
      "harness": "claude-code",
      "type": "decision",
      "title": "Chose RS256 + JWKS TTL=5m over static PEM",
      "files": ["src/auth/verify.ts"],
      "tokens": 84
    }
  ]
}`,
    },
    mem_timeline: {
      badge: "LAYER 2 · CROSS-HARNESS CHRONOLOGICAL CONTEXT",
      tokens: "~200–400 tokens",
      desc: "Fetches a chronological window of observations before and after a specific anchor observation ID, unifying work across Claude Code, Codex CLI, and Antigravity into a single continuous project timeline.",
      call: `{
  "name": "mem_timeline",
  "arguments": {
    "anchor": 412,
    "depth_before": 3,
    "depth_after": 3
  }
}`,
      resp: `{
  "anchor": 412,
  "timeline": [
    { "id": 411, "harness": "codex-cli",   "title": "Fixed refresh lock race" },
    { "id": 412, "harness": "claude-code", "isAnchor": true, "title": "Chose RS256 + JWKS" },
    { "id": 413, "harness": "antigravity", "title": "Fixed expired kid fallback test" }
  ]
}`,
    },
    mem_get: {
      badge: "LAYER 3 · FULL STRUCTURED PAYLOADS",
      tokens: "~400–800 tokens / item",
      desc: "Retrieves the full structured narrative, atomic facts list, concept tags, and touched file actions exclusively for the specific observation IDs you selected from mem_search or mem_timeline.",
      call: `{
  "name": "mem_get",
  "arguments": {
    "ids": [412]
  }
}`,
      resp: `{
  "count": 1,
  "observations": [{
    "id": 412,
    "harness": "claude-code",
    "type": "decision",
    "title": "Chose RS256 + JWKS TTL=5m over static PEM",
    "narrative": "Selected asymmetric RS256 with JWKS rotation...",
    "facts": ["Keep ALLOW_LEGACY_JWT=1 fallback until v2.4"],
    "files": [{ "filePath": "src/auth/verify.ts", "action": "modified" }]
  }]
}`,
    },
    mem_save: {
      badge: "EXPLICIT WRITE · PIN DURABLE KNOWLEDGE",
      tokens: "~50 tokens",
      desc: "Explicitly saves an architectural decision, bugfix root cause, convention, gotcha, or handoff checkpoint directly into SQLite (auto-tagged via AI_MEM_HARNESS). Also updates the branch Live Handoff Card when type is decision/handoff.",
      call: `{
  "name": "mem_save",
  "arguments": {
    "type": "decision",
    "title": "Keep HS256 fallback behind ALLOW_LEGACY_JWT=1",
    "narrative": "Ensures zero-downtime token rollover until v2.4.",
    "files": ["src/auth/verify.ts"],
    "blockers": []
  }
}`,
      resp: `{
  "saved": true,
  "id": 415,
  "project": "acme/api",
  "branch": "feat/rs256",
  "harness": "codex-cli",
  "type": "decision"
}`,
    },
  };

  const mcpBtns = document.querySelectorAll("[data-mcp]");
  const mcpBadge = document.getElementById("mcpBadge");
  const mcpName = document.getElementById("mcpName");
  const mcpTokens = document.getElementById("mcpTokens");
  const mcpDesc = document.getElementById("mcpDesc");
  const mcpCall = document.getElementById("mcpCall");
  const mcpResp = document.getElementById("mcpResp");

  function renderMcp(key) {
    const doc = MCP_DOCS[key];
    if (!doc) return;
    mcpBtns.forEach((b) => b.classList.toggle("active", b.getAttribute("data-mcp") === key));
    mcpBadge.textContent = doc.badge;
    mcpName.innerHTML = `<code>${key}</code>`;
    mcpTokens.textContent = doc.tokens;
    mcpDesc.textContent = doc.desc;
    mcpCall.textContent = doc.call;
    mcpResp.textContent = doc.resp;
  }

  mcpBtns.forEach((b) => {
    b.addEventListener("click", () => renderMcp(b.getAttribute("data-mcp")));
  });
  renderMcp("mem_handoff");

  // ---------------------------------------------------------------------------
  // 5. One-Click Copy Buttons
  // ---------------------------------------------------------------------------
  document.querySelectorAll("[data-copy]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const code = btn.closest(".code-block")?.querySelector("pre code")?.textContent || "";
      try {
        await navigator.clipboard.writeText(code.trim());
        const prev = btn.textContent;
        btn.textContent = "Copied ✓";
        btn.classList.add("copied");
        setTimeout(() => {
          btn.textContent = prev;
          btn.classList.remove("copied");
        }, 1600);
      } catch {
        btn.textContent = "Select & Copy";
      }
    });
  });

  // ---------------------------------------------------------------------------
  // 6. Scroll Reveal & Active Nav Scrollspy
  // ---------------------------------------------------------------------------
  const reveals = document.querySelectorAll(".reveal");
  if ("IntersectionObserver" in window) {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08 }
    );
    reveals.forEach((el) => observer.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add("is-visible"));
  }

  const sections = ["install", "architecture", "harnesses", "mcp", "storage", "cli"]
    .map((id) => document.getElementById(id))
    .filter(Boolean);
  const navLinks = document.querySelectorAll("[data-nav]");

  const updateScrollSpy = () => {
    const scrollPos = window.scrollY + 120;
    let current = "";
    for (const sec of sections) {
      if (sec.offsetTop <= scrollPos) current = sec.id;
    }
    navLinks.forEach((a) => {
      a.classList.toggle("active", a.getAttribute("data-nav") === current);
    });
  };
  window.addEventListener("scroll", updateScrollSpy, { passive: true });
  updateScrollSpy();
})();
