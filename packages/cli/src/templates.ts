import { AI_MEM_VERSION } from "@ai-mem/core";

export interface PluginBundleFiles {
  [relativePath: string]: string;
}

export const SHARED_RULES_MD = `# Shared Cross-Harness Memory (ai-mem)

You are connected to **ai-mem**, a persistent memory store shared across **Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI**, and **Pi**.

## Progressive Disclosure Workflow
1. At the start of a task (especially after switching harnesses or branches), review the injected \`<ai-mem-context>\` or call \`mem_handoff\` to see the latest working state, blockers, and decisions from any harness.
2. When you need historical context, **always search progressively**:
   - **Layer 1:** Call \`mem_search\` with concise keywords or file filters to get lightweight index IDs.
   - **Layer 2:** Call \`mem_timeline(anchor=<id>)\` to inspect surrounding cross-harness activity.
   - **Layer 3:** Call \`mem_get(ids=[...])\` only for the specific IDs whose full details you need.
3. Call \`mem_save\` when you finalize an important architectural decision, uncover a non-obvious gotcha/root cause, or want to leave a clean handoff note before switching harnesses.
4. Never store secrets, API keys, or credentials in \`mem_save\`.
`;

export const SHARED_SKILL_MD = `---
name: ai-mem-workflow
description: Use shared cross-harness memory (Claude Code, OpenAI Codex CLI, Antigravity CLI, Pi) via 3-layer progressive disclosure and live handoff cards.
---

# Cross-Harness Memory Workflow

Use the \`ai-mem\` memory tools whenever resuming work from another harness, investigating past decisions, or pinning critical findings:

1. **Check Active Handoff (\`mem_handoff\`)**: Pull the current branch's goal, completed work, open blockers, active decisions, and recently touched files.
2. **Search Index First (\`mem_search\`)**: Query by keyword, file path, harness, or observation type to get compact IDs (~50-80 tokens/result).
3. **Inspect Surrounding Context (\`mem_timeline\`)**: Anchor on a promising observation ID to view sequential events across Claude Code, Codex CLI, Antigravity, and Pi.
4. **Expand Selectively (\`mem_get\`)**: Fetch full narratives and facts only for the 1-3 IDs you actually need.
5. **Pin Durable Knowledge (\`mem_save\`)**: Save architectural decisions, root causes, conventions, or explicit handoff checkpoints so the next harness picks up effortlessly.
`;

export function buildAntigravityPluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    "plugin.json":
      JSON.stringify(
        {
          name: "ai-mem",
          displayName: "AI Memory (Cross-Harness)",
          description:
            "Shared persistent memory and live handoff cards across Antigravity CLI, Claude Code, OpenAI Codex CLI, and Pi.",
          version: AI_MEM_VERSION,
          suggestedPrompts: [
            "Check the latest handoff from my previous session and continue",
            "Search shared memory for recent architectural decisions in this repo",
            "Save a handoff note summarizing current progress and blockers",
          ],
        },
        null,
        2
      ) + "\n",
    // Antigravity native plugins MUST place hooks.json at the plugin root with named top-level keys
    "hooks.json":
      JSON.stringify(
        {
          "ai-mem": {
            SessionStart: [
              {
                type: "command",
                command: `${binaryCmd} hook antigravity SessionStart`,
                timeout: 5,
              },
            ],
            PreInvocation: [
              {
                type: "command",
                command: `${binaryCmd} hook antigravity PreInvocation`,
                timeout: 5,
              },
            ],
            PostToolUse: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook antigravity PostToolUse`,
                    timeout: 5,
                  },
                ],
              },
            ],
            Stop: [
              {
                type: "command",
                command: `${binaryCmd} hook antigravity Stop`,
                timeout: 5,
              },
            ],
          },
        },
        null,
        2
      ) + "\n",
    "mcp_config.json":
      JSON.stringify(
        {
          mcpServers: {
            "ai-mem": {
              command: binaryCmd,
              args: ["mcp"],
              env: {
                AI_MEM_HARNESS: "antigravity",
              },
            },
          },
        },
        null,
        2
      ) + "\n",
    "rules/AGENTS.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}

export function buildClaudeCodePluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    ".claude-plugin/plugin.json":
      JSON.stringify(
        {
          name: "ai-mem",
          version: AI_MEM_VERSION,
          description:
            "Shared persistent memory and live handoff cards across Claude Code, OpenAI Codex CLI, Antigravity CLI, and Pi.",
          hooks: "./hooks/hooks.json",
          mcpServers: "./.mcp.json",
        },
        null,
        2
      ) + "\n",
    "hooks/hooks.json":
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code SessionStart`,
                    timeout: 5,
                  },
                ],
              },
            ],
            UserPromptSubmit: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code UserPromptSubmit`,
                    timeout: 5,
                  },
                ],
              },
            ],
            PostToolUse: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code PostToolUse`,
                    timeout: 5,
                  },
                ],
              },
            ],
            Stop: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code Stop`,
                    timeout: 5,
                  },
                ],
              },
            ],
            SessionEnd: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code SessionEnd`,
                    timeout: 5,
                  },
                ],
              },
            ],
          },
        },
        null,
        2
      ) + "\n",
    ".mcp.json":
      JSON.stringify(
        {
          mcpServers: {
            "ai-mem": {
              command: binaryCmd,
              args: ["mcp"],
              env: {
                AI_MEM_HARNESS: "claude-code",
              },
            },
          },
        },
        null,
        2
      ) + "\n",
    "CLAUDE.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}

export function buildCodexHooksObject(binaryCmd = "ai-mem"): {
  hooks: Record<string, Array<{ hooks: Array<{ type: "command"; command: string }> }>>;
} {
  return {
    hooks: {
      SessionStart: [
        {
          hooks: [
            {
              type: "command",
              command: `${binaryCmd} hook codex-cli SessionStart`,
            },
          ],
        },
      ],
      UserPromptSubmit: [
        {
          hooks: [
            {
              type: "command",
              command: `${binaryCmd} hook codex-cli UserPromptSubmit`,
            },
          ],
        },
      ],
      PostToolUse: [
        {
          hooks: [
            {
              type: "command",
              command: `${binaryCmd} hook codex-cli PostToolUse`,
            },
          ],
        },
      ],
      Stop: [
        {
          hooks: [
            {
              type: "command",
              command: `${binaryCmd} hook codex-cli Stop`,
            },
          ],
        },
      ],
    },
  };
}

export function buildCodexCliPluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    ".codex-plugin/plugin.json":
      JSON.stringify(
        {
          name: "ai-mem",
          version: AI_MEM_VERSION,
          description:
            "Shared persistent memory and live handoff cards across OpenAI Codex CLI, Claude Code, Antigravity CLI, and Pi.",
          hooks: "./hooks/hooks.json",
          mcp: "./mcp.json",
        },
        null,
        2
      ) + "\n",
    "hooks/hooks.json": JSON.stringify(buildCodexHooksObject(binaryCmd), null, 2) + "\n",
    "mcp.json":
      JSON.stringify(
        {
          mcpServers: {
            "ai-mem": {
              command: binaryCmd,
              args: ["mcp"],
              env: {
                AI_MEM_HARNESS: "codex-cli",
              },
            },
          },
        },
        null,
        2
      ) + "\n",
    "AGENTS.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}

export function buildPiExtensionSource(binaryCmd = "ai-mem"): string {
  const binLiteral = JSON.stringify(binaryCmd);
  return `import { spawn } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { StringEnum } from "@mariozechner/pi-ai";
import { Type } from "@sinclair/typebox";

const AI_MEM_BIN = process.env.AI_MEM_BIN || ${binLiteral};

const HARNESS_ENUM = StringEnum(["claude-code", "codex-cli", "antigravity", "pi"] as const);
const OBS_TYPE_ENUM = StringEnum([
  "decision",
  "bugfix",
  "discovery",
  "refactor",
  "convention",
  "gotcha",
  "handoff",
  "note",
] as const);

function isSelfMemoryTool(toolName: string): boolean {
  const lower = toolName.toLowerCase();
  return (
    lower.includes("ai-mem") ||
    lower.includes("ai_mem") ||
    /(^|[:_./-])mem_(handoff|search|timeline|get|save)$/.test(lower)
  );
}

function getModelLabel(ctx: ExtensionContext): string | undefined {
  if (!ctx.model) return undefined;
  return ctx.model.provider ? \`\${ctx.model.provider}/\${ctx.model.id}\` : ctx.model.id;
}

function getSessionMeta(ctx: ExtensionContext): {
  session_id: string;
  session_file?: string;
  cwd: string;
  model?: string;
} {
  return {
    session_id: ctx.sessionManager.getSessionId() || "pi-default",
    session_file: ctx.sessionManager.getSessionFile(),
    cwd: ctx.cwd || process.cwd(),
    model: getModelLabel(ctx),
  };
}

function runAiMem(
  args: string[],
  stdinPayload: unknown,
  timeoutMs = 5000,
  signal?: AbortSignal
): Promise<{ stdout: string; stderr: string; code: number | null }> {
  return new Promise((resolve) => {
    let settled = false;
    const done = (res: { stdout: string; stderr: string; code: number | null }) => {
      if (!settled) {
        settled = true;
        resolve(res);
      }
    };

    try {
      const child = spawn(AI_MEM_BIN, args, {
        stdio: ["pipe", "pipe", "pipe"],
        env: { ...process.env, AI_MEM_HARNESS: "pi" },
      });

      let stdout = "";
      let stderr = "";

      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        done({ stdout, stderr, code: null });
      }, timeoutMs);

      const onAbort = () => {
        clearTimeout(timer);
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        done({ stdout, stderr, code: null });
      };

      if (signal) {
        if (signal.aborted) {
          onAbort();
          return;
        }
        signal.addEventListener("abort", onAbort, { once: true });
      }

      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.stderr?.on("data", (chunk) => {
        stderr += String(chunk);
      });
      child.on("error", () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        done({ stdout, stderr, code: 1 });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        done({ stdout, stderr, code });
      });

      try {
        child.stdin?.end(JSON.stringify(stdinPayload ?? {}));
      } catch {
        // ignore broken pipe
      }
    } catch {
      done({ stdout: "", stderr: "", code: 1 });
    }
  });
}

function fireAndForgetHook(eventName: string, payload: unknown): void {
  try {
    const child = spawn(AI_MEM_BIN, ["hook", "pi", eventName], {
      stdio: ["pipe", "ignore", "ignore"],
      detached: true,
      env: { ...process.env, AI_MEM_HARNESS: "pi" },
    });
    child.on("error", () => {});
    try {
      child.stdin?.end(JSON.stringify(payload ?? {}));
    } catch {
      // ignore
    }
    child.unref();
  } catch {
    // Always fail open so Pi is never blocked
  }
}

async function runMemoryTool(
  toolName: string,
  params: Record<string, unknown>,
  ctx: ExtensionContext,
  signal?: AbortSignal
): Promise<{ content: Array<{ type: "text"; text: string }>; details: Record<string, unknown> }> {
  const payload = {
    ...params,
    cwd: typeof params.cwd === "string" && params.cwd.trim() ? params.cwd : ctx.cwd,
  };
  const res = await runAiMem(["tool", toolName], payload, 10_000, signal);
  const text =
    res.stdout.trim() ||
    res.stderr.trim() ||
    JSON.stringify({ error: \`Failed to execute \${toolName} via \${AI_MEM_BIN}\` });
  return {
    content: [{ type: "text", text }],
    details: {},
  };
}

export default function aiMemExtension(pi: ExtensionAPI): void {
  let cachedContext = "";

  // 1. Session lifecycle: load shared handoff + recent observations index
  pi.on("session_start", async (event, ctx) => {
    cachedContext = "";
    const meta = getSessionMeta(ctx);
    const res = await runAiMem(
      ["hook", "pi", "session_start"],
      {
        event: "session_start",
        reason: event.reason,
        ...meta,
      },
      4000
    );

    try {
      const parsed = JSON.parse(res.stdout.trim() || "{}") as {
        additionalContext?: string;
        userBanner?: string;
      };
      if (parsed.additionalContext) {
        cachedContext = parsed.additionalContext;
      }
      if (ctx.hasUI) {
        ctx.ui.setStatus("ai-mem", "🧠 ai-mem");
        if (parsed.userBanner) {
          ctx.ui.notify(parsed.userBanner, "info");
        }
      }
    } catch {
      // Fail open on invalid JSON
    }
  });

  // 2. Turn start: record prompt and inject prompt-cache-stable <ai-mem-context>
  pi.on("before_agent_start", async (event, ctx) => {
    const meta = getSessionMeta(ctx);
    const payload = {
      event: "before_agent_start",
      prompt: event.prompt,
      ...meta,
    };

    if (!cachedContext) {
      const res = await runAiMem(["hook", "pi", "before_agent_start"], payload, 2500);
      try {
        const parsed = JSON.parse(res.stdout.trim() || "{}") as {
          additionalContext?: string;
          userBanner?: string;
        };
        if (parsed.additionalContext) {
          cachedContext = parsed.additionalContext;
        }
        if (ctx.hasUI && parsed.userBanner) {
          ctx.ui.notify(parsed.userBanner, "info");
        }
      } catch {
        // ignore
      }
    } else {
      fireAndForgetHook("before_agent_start", payload);
    }

    if (cachedContext) {
      return {
        systemPrompt: \`\${event.systemPrompt}\\n\\n\${cachedContext}\`,
      };
    }
  });

  // 3. Tool observation: non-blocking capture of read/edit/write/bash/grep/find/ls
  pi.on("tool_result", (event, ctx) => {
    if (isSelfMemoryTool(event.toolName)) return;
    const meta = getSessionMeta(ctx);
    fireAndForgetHook("tool_result", {
      event: "tool_result",
      ...meta,
      tool_name: event.toolName,
      tool_call_id: event.toolCallId,
      tool_input: event.input,
      content: event.content,
      is_error: event.isError,
    });
  });

  // 4. Turn stop: flush events to Observer & refresh shared Live Handoff Card
  pi.on("agent_end", (_event, ctx) => {
    const meta = getSessionMeta(ctx);
    fireAndForgetHook("agent_end", {
      event: "agent_end",
      ...meta,
    });
  });

  // 5. Session shutdown: mark session closed cleanly
  pi.on("session_shutdown", async (_event, ctx) => {
    const meta = getSessionMeta(ctx);
    await runAiMem(
      ["hook", "pi", "session_shutdown"],
      {
        event: "session_shutdown",
        ...meta,
      },
      1500
    );
  });

  // 6. Native 3-layer progressive disclosure memory tools (no MCP bridge required)
  pi.registerTool({
    name: "mem_handoff",
    label: "Memory Handoff",
    description:
      "Layer 0 (Live Handoff): Retrieve the active working-state handoff card for the current project and git branch from Claude Code, Codex CLI, Antigravity, or Pi.",
    promptSnippet: "Fetch the active cross-harness handoff card for the current repo/branch",
    promptGuidelines: [
      "At the start of a task after switching harnesses or branches, review <ai-mem-context> or call mem_handoff.",
    ],
    parameters: Type.Object({
      cwd: Type.Optional(Type.String({ description: "Workspace directory path (defaults to current cwd)." })),
      branch: Type.Optional(Type.String({ description: "Optional git branch override." })),
    }),
    execute: (_toolCallId, params, signal, _onUpdate, ctx) =>
      runMemoryTool("mem_handoff", params, ctx, signal),
  });

  pi.registerTool({
    name: "mem_search",
    label: "Memory Search",
    description:
      "Layer 1 (Compact Index): Search shared cross-harness memory (Claude Code, Codex CLI, Antigravity, Pi) and return lightweight index rows with observation IDs.",
    promptSnippet: "Search shared cross-harness memory index before mem_timeline/mem_get",
    promptGuidelines: [
      "Use progressive disclosure: mem_search -> mem_timeline(anchor) -> mem_get(ids) instead of loading everything.",
    ],
    parameters: Type.Object({
      query: Type.Optional(Type.String({ description: "Keywords, symbols, error strings, or concepts." })),
      cwd: Type.Optional(Type.String({ description: "Workspace path to scope search to current project." })),
      all_projects: Type.Optional(Type.Boolean({ description: "Search across all projects if true." })),
      branch: Type.Optional(Type.String({ description: "Optional git branch filter/boost." })),
      harness: Type.Optional(HARNESS_ENUM),
      type: Type.Optional(OBS_TYPE_ENUM),
      file: Type.Optional(Type.String({ description: "Optional repo-relative file path substring filter." })),
      since: Type.Optional(Type.String({ description: "Optional ISO-8601 timestamp lower bound." })),
      limit: Type.Optional(Type.Number({ description: "Max index rows to return (default 12, max 50)." })),
    }),
    execute: (_toolCallId, params, signal, _onUpdate, ctx) =>
      runMemoryTool("mem_search", params, ctx, signal),
  });

  pi.registerTool({
    name: "mem_timeline",
    label: "Memory Timeline",
    description:
      "Layer 2 (Chronological Context): Retrieve surrounding observations before and after a specific anchor observation ID across all harnesses.",
    promptSnippet: "Inspect chronological cross-harness observations around an anchor ID",
    parameters: Type.Object({
      anchor: Type.Number({ description: "Observation ID from mem_search to anchor around." }),
      depth_before: Type.Optional(Type.Number({ description: "Observations before anchor (default 4)." })),
      depth_after: Type.Optional(Type.Number({ description: "Observations after anchor (default 4)." })),
    }),
    execute: (_toolCallId, params, signal, _onUpdate, ctx) =>
      runMemoryTool("mem_timeline", params, ctx, signal),
  });

  pi.registerTool({
    name: "mem_get",
    label: "Memory Get",
    description:
      "Layer 3 (Full Details): Fetch complete structured narratives, atomic facts, concepts, and file lists for specific observation IDs.",
    promptSnippet: "Fetch full narratives and facts for selected observation IDs",
    parameters: Type.Object({
      ids: Type.Array(Type.Number(), { description: "Observation IDs to fetch in full." }),
    }),
    execute: (_toolCallId, params, signal, _onUpdate, ctx) =>
      runMemoryTool("mem_get", params, ctx, signal),
  });

  pi.registerTool({
    name: "mem_save",
    label: "Memory Save",
    description:
      "Explicit Write: Pin an important architectural decision, bugfix root cause, gotcha, convention, or handoff note into shared cross-harness memory.",
    promptSnippet: "Save a durable decision, gotcha, or handoff note to shared memory",
    promptGuidelines: [
      "Call mem_save after resolving a non-obvious bug, making an architectural decision, or leaving a handoff note. Never store secrets.",
    ],
    parameters: Type.Object({
      title: Type.String({ description: "Concise 8-15 word title." }),
      narrative: Type.String({ description: "Detailed explanation: context, decision/fix, rationale, outcome." }),
      type: Type.Optional(OBS_TYPE_ENUM),
      facts: Type.Optional(Type.Array(Type.String(), { description: "Optional atomic bullet facts." })),
      concepts: Type.Optional(Type.Array(Type.String(), { description: "Optional lowercase keyword tags." })),
      files: Type.Optional(Type.Array(Type.String(), { description: "Optional relevant file paths." })),
      goal: Type.Optional(Type.String({ description: "Optional active goal update for Live Handoff Card." })),
      blockers: Type.Optional(Type.Array(Type.String(), { description: "Optional active blockers." })),
      cwd: Type.Optional(Type.String({ description: "Workspace directory path." })),
      harness: Type.Optional(HARNESS_ENUM),
    }),
    execute: (_toolCallId, params, signal, _onUpdate, ctx) =>
      runMemoryTool("mem_save", params, ctx, signal),
  });

  // 7. Interactive TUI slash commands
  pi.registerCommand("handoff", {
    description: "Display the live ai-mem handoff card for the current repo/branch",
    handler: async (_args, ctx) => {
      const res = await runAiMem(["handoff", "--cwd", ctx.cwd], {}, 5000);
      const output = res.stdout.trim() || "No active handoff found for this repo/branch.";
      if (ctx.hasUI) {
        ctx.ui.notify(output, "info");
      }
    },
  });

  pi.registerCommand("mem", {
    description: "Search shared ai-mem observations from the TUI (usage: /mem <query>)",
    handler: async (args, ctx) => {
      const query = args.trim();
      const cliArgs = query
        ? ["search", query, "--cwd", ctx.cwd, "--limit", "10"]
        : ["search", "--cwd", ctx.cwd, "--limit", "10"];
      const res = await runAiMem(cliArgs, {}, 5000);
      const output = res.stdout.trim() || "No matching observations.";
      if (ctx.hasUI) {
        ctx.ui.notify(output, "info");
      }
    },
  });
}
`;
}

export function buildPiPluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    "extensions/ai-mem.ts": buildPiExtensionSource(binaryCmd),
    "AGENTS.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}
