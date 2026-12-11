import { describe, expect, test } from "bun:test";
import { formatHookOutput, parseHookInput } from "@ai-mem/adapters";

describe("adapters: Claude Code", () => {
  test("parses PostToolUse and formats SessionStart additionalContext", () => {
    const parsed = parseHookInput("claude-code", {
      session_id: "cc-123",
      cwd: "/repo",
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      tool_use_id: "toolu_1",
      tool_input: { file_path: "/repo/src/index.ts" },
      tool_response: "File updated successfully",
    });

    expect(parsed.event?.eventType).toBe("tool.observed");
    expect(parsed.event?.canonicalTool).toBe("file.write");
    expect(parsed.event?.files).toEqual([{ path: "src/index.ts", action: "modified" }]);

    const out = formatHookOutput(
      "claude-code",
      "SessionStart",
      "<ai-mem-context>...</ai-mem-context>",
      "🧠 ai-mem loaded · repo (main)"
    );
    expect(out).toEqual({
      systemMessage: "🧠 ai-mem loaded · repo (main)",
      hookSpecificOutput: {
        hookEventName: "SessionStart",
        additionalContext: "<ai-mem-context>...</ai-mem-context>",
      },
    });
  });

  test("ignores ai-mem self tool calls to prevent recursion", () => {
    const parsed = parseHookInput("claude-code", {
      session_id: "cc-123",
      cwd: "/repo",
      hook_event_name: "PostToolUse",
      tool_name: "mcp__ai-mem__mem_search",
      tool_input: { query: "auth" },
    });
    expect(parsed.event).toBeNull();
  });
});

describe("adapters: OpenAI Codex CLI", () => {
  test("extracts files from apply_patch payloads", () => {
    const patch = `*** Begin Patch
*** Update File: src/auth/verify.ts
@@
-hs256
+rs256
*** Add File: src/auth/jwks.ts
+export const ttl = 300;
*** End Patch`;

    const parsed = parseHookInput("codex-cli", {
      session_id: "cx-99",
      cwd: "/repo",
      hook_event_name: "PostToolUse",
      tool_name: "apply_patch",
      tool_input: { input: patch },
      tool_response: { status: "applied" },
    });

    expect(parsed.event?.harness).toBe("codex-cli");
    expect(parsed.event?.canonicalTool).toBe("file.write");
    expect(parsed.event?.files).toEqual([
      { path: "src/auth/verify.ts", action: "modified" },
      { path: "src/auth/jwks.ts", action: "created" },
    ]);
  });
});

describe("adapters: Antigravity CLI", () => {
  test("debounces PreInvocation on invocationNum > 0", () => {
    const first = parseHookInput("antigravity", {
      conversationId: "agy-1",
      cwd: "/repo",
      hookEventName: "PreInvocation",
      invocationNum: 0,
      lastUserInput: "Fix RS256 test",
    });
    expect(first.event?.eventType).toBe("turn.start");
    expect(first.event?.prompt).toBe("Fix RS256 test");

    const followUp = parseHookInput("antigravity", {
      conversationId: "agy-1",
      cwd: "/repo",
      hookEventName: "PreInvocation",
      invocationNum: 2,
      lastUserInput: "Fix RS256 test",
    });
    expect(followUp.event).toBeNull();
  });

  test("emits strict camelCase protojson injectSteps with user_markdown on SessionStart and decision on Stop", () => {
    const startOut = formatHookOutput(
      "antigravity",
      "SessionStart",
      "<ai-mem-context/>",
      "🧠 ai-mem loaded · repo (main)"
    );
    expect(startOut).toEqual({
      injectSteps: [
        {
          systemMessage: {
            systemMessage: "<ai-mem-context/>",
            metadata: {
              user_markdown: "🧠 ai-mem loaded · repo (main)",
            },
          },
        },
      ],
    });
    expect("additionalContext" in startOut).toBe(false);

    const stopOut = formatHookOutput("antigravity", "Stop");
    expect(stopOut).toEqual({ decision: "allow" });

    // Brand-new repo (0 observations): systemMessage must stay non-empty so Antigravity renders user_markdown
    const emptyRepoOut = formatHookOutput(
      "antigravity",
      "SessionStart",
      "",
      "🧠 ai-mem active · new-repo (main) · 0 observations yet"
    ) as { injectSteps: Array<{ systemMessage: { systemMessage: string; metadata?: { user_markdown?: string } } }> };
    expect(emptyRepoOut.injectSteps[0]?.systemMessage.systemMessage.length).toBeGreaterThan(0);
    expect(emptyRepoOut.injectSteps[0]?.systemMessage.metadata?.user_markdown).toContain("ai-mem active");
  });

  test("captures PostToolUse with transcriptPath and stepIdx", () => {
    const parsed = parseHookInput("antigravity", {
      conversationId: "agy-1",
      cwd: "/repo",
      hookEventName: "PostToolUse",
      transcriptPath: "/tmp/transcript.jsonl",
      stepIdx: 7,
      toolCall: {
        id: "call_42",
        name: "run_command",
        args: { CommandLine: "bun test" },
      },
    });
    expect(parsed.event?.canonicalTool).toBe("shell.exec");
    expect(parsed.event?.toolCallId).toBe("call_42");
    expect(parsed.event?.transcriptPath).toBe("/tmp/transcript.jsonl");
    expect(parsed.event?.stepIdx).toBe(7);
  });
});

describe("adapters: Pi coding agent", () => {
  test("parses tool_result content blocks and formats session_start output", () => {
    const parsed = parseHookInput("pi", {
      event: "tool_result",
      session_id: "pi-sess-1",
      session_file: "/tmp/pi-session.jsonl",
      cwd: "/repo",
      model: "anthropic/claude-sonnet-4-5",
      tool_name: "edit",
      tool_call_id: "tc_7",
      tool_input: { path: "/repo/src/server.ts" },
      content: [{ type: "text", text: "Successfully replaced text in src/server.ts." }],
      is_error: false,
    });

    expect(parsed.event?.harness).toBe("pi");
    expect(parsed.event?.eventType).toBe("tool.observed");
    expect(parsed.event?.canonicalTool).toBe("file.write");
    expect(parsed.event?.files).toEqual([{ path: "src/server.ts", action: "modified" }]);
    expect(parsed.event?.toolResult).toBe("Successfully replaced text in src/server.ts.");
    expect(parsed.event?.transcriptPath).toBe("/tmp/pi-session.jsonl");

    const startOut = formatHookOutput(
      "pi",
      "session_start",
      "<ai-mem-context>...</ai-mem-context>",
      "🧠 ai-mem · repo (main)"
    );
    expect(startOut).toEqual({
      additionalContext: "<ai-mem-context>...</ai-mem-context>",
      userBanner: "🧠 ai-mem · repo (main)",
    });
  });

  test("ignores native mem_* tools and maps agent_end + session_shutdown", () => {
    const ignored = parseHookInput("pi", {
      event: "tool_result",
      session_id: "pi-sess-1",
      cwd: "/repo",
      tool_name: "mem_search",
      tool_input: { query: "auth" },
    });
    expect(ignored.event).toBeNull();

    const stop = parseHookInput("pi", {
      event: "agent_end",
      session_id: "pi-sess-1",
      cwd: "/repo",
    });
    expect(stop.event?.eventType).toBe("turn.stop");

    const shutdown = parseHookInput("pi", {
      event: "session_shutdown",
      session_id: "pi-sess-1",
      cwd: "/repo",
    });
    expect(shutdown.event?.eventType).toBe("session.end");
  });
});
