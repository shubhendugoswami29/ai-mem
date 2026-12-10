import { spawn } from "node:child_process";
import type { ExtensionAPI, ExtensionContext } from "@mariozechner/pi-coding-agent";
import { StringEnum } from "@mariozechner/pi-ai";
import { Type } from "@sinclair/typebox";

const AI_MEM_BIN = process.env.AI_MEM_BIN || "ai-mem";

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
  return ctx.model.provider ? `${ctx.model.provider}/${ctx.model.id}` : ctx.model.id;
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
    JSON.stringify({ error: `Failed to execute ${toolName} via ${AI_MEM_BIN}` });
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
        systemPrompt: `${event.systemPrompt}\n\n${cachedContext}`,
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
