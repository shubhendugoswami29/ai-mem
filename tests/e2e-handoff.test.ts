import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatHookOutput, parseHookInput } from "@ai-mem/adapters";
import { getDefaultConfig } from "@ai-mem/core";
import {
  createDaemonFetchHandler,
  MemoryEngine,
  spoolEventToInbox,
} from "@ai-mem/daemon";
import { createStreamableHttpMcpHandler, handleJsonRpcRequest } from "@ai-mem/mcp";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop()!;
    rmSync(d, { recursive: true, force: true });
  }
});

describe("e2e: 3-harness relay (Claude Code -> Antigravity CLI -> Codex CLI)", () => {
  test("preserves live handoff, enriches Antigravity transcript, and serves unified MCP timeline", async () => {
    const homeDir = makeTempDir("ai-mem-home-");
    const repoDir = makeTempDir("ai-mem-repo-");
    const transcriptFile = join(homeDir, "agy-transcript.jsonl");

    const config = getDefaultConfig(homeDir);
    config.observer.provider = "heuristic";
    const engine = new MemoryEngine(config);

    // ------------------------------------------------------------------
    // 1. Claude Code starts work, edits auth file, hits a failing test
    // ------------------------------------------------------------------
    const ccPrompt = parseHookInput("claude-code", {
      session_id: "cc-session-1",
      cwd: repoDir,
      hook_event_name: "UserPromptSubmit",
      prompt: "Migrate JWT verification from HS256 to RS256",
    });
    await engine.ingestEvent(ccPrompt.event!);

    const ccEdit = parseHookInput("claude-code", {
      session_id: "cc-session-1",
      cwd: repoDir,
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      tool_input: { file_path: join(repoDir, "src/auth/verify.ts") },
      tool_response: "Updated verify.ts",
    });
    await engine.ingestEvent(ccEdit.event!);

    const ccFailTest = parseHookInput("claude-code", {
      session_id: "cc-session-1",
      cwd: repoDir,
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_input: { command: "bun test tests/auth.spec.ts" },
      tool_response: "FAIL tests/auth.spec.ts:84 expired kid fallback",
      error: "exit status 1",
    });
    await engine.ingestEvent(ccFailTest.event!);

    const ccStop = parseHookInput("claude-code", {
      session_id: "cc-session-1",
      cwd: repoDir,
      hook_event_name: "Stop",
    });
    await engine.ingestEvent(ccStop.event!, { flushSync: true });

    // ------------------------------------------------------------------
    // 2. Developer switches to Antigravity CLI -> receives live handoff!
    // ------------------------------------------------------------------
    const agyStart = parseHookInput("antigravity", {
      conversationId: "agy-conv-1",
      cwd: repoDir,
      hookEventName: "SessionStart",
    });
    const agyStartResult = await engine.ingestEvent(agyStart.event!);
    const agyStartOutput = formatHookOutput(
      "antigravity",
      agyStart.rawEventName,
      agyStartResult.context?.rendered
    ) as { injectSteps: Array<{ systemMessage: { systemMessage: string } }> };

    const injected = agyStartOutput.injectSteps[0]!.systemMessage.systemMessage;
    expect(injected).toContain('last_harness="claude-code"');
    expect(injected).toContain("Migrate JWT verification from HS256 to RS256");
    expect(injected).toContain("Failing `bun test tests/auth.spec.ts`");

    // Antigravity fixes the test; PostToolUse omits output, so transcriptPath carries it!
    writeFileSync(
      transcriptFile,
      JSON.stringify({
        toolCallId: "agy_call_test",
        output: "3 pass, 0 fail (bun test tests/auth.spec.ts)",
      }) + "\n",
      "utf8"
    );

    const agyPre = parseHookInput("antigravity", {
      conversationId: "agy-conv-1",
      cwd: repoDir,
      hookEventName: "PreInvocation",
      invocationNum: 0,
      lastUserInput: "Fix expired kid fallback in auth tests",
    });
    await engine.ingestEvent(agyPre.event!);

    const agyEdit = parseHookInput("antigravity", {
      conversationId: "agy-conv-1",
      cwd: repoDir,
      hookEventName: "PostToolUse",
      transcriptPath: transcriptFile,
      stepIdx: 4,
      toolCall: {
        id: "agy_call_edit",
        name: "edit_file",
        args: { Path: join(repoDir, "tests/auth.spec.ts") },
      },
    });
    await engine.ingestEvent(agyEdit.event!);

    const agyTest = parseHookInput("antigravity", {
      conversationId: "agy-conv-1",
      cwd: repoDir,
      hookEventName: "PostToolUse",
      transcriptPath: transcriptFile,
      stepIdx: 5,
      toolCall: {
        id: "agy_call_test",
        name: "run_command",
        args: { CommandLine: "bun test tests/auth.spec.ts" },
      },
    });
    await engine.ingestEvent(agyTest.event!);

    const agyStop = parseHookInput("antigravity", {
      conversationId: "agy-conv-1",
      cwd: repoDir,
      hookEventName: "Stop",
    });
    await engine.ingestEvent(agyStop.event!, { flushSync: true });

    // ------------------------------------------------------------------
    // 3. Developer switches to OpenAI Codex CLI -> blocker is cleared!
    // ------------------------------------------------------------------
    const cxStart = parseHookInput("codex-cli", {
      session_id: "cx-session-1",
      cwd: repoDir,
      hook_event_name: "SessionStart",
    });
    const cxStartResult = await engine.ingestEvent(cxStart.event!);
    const cxStartOutput = formatHookOutput(
      "codex-cli",
      cxStart.rawEventName,
      cxStartResult.context?.rendered
    ) as { hookSpecificOutput: { additionalContext: string } };

    expect(cxStartOutput.hookSpecificOutput.additionalContext).toContain('last_harness="antigravity"');
    expect(cxStartOutput.hookSpecificOutput.additionalContext).not.toContain("Open Blockers:");

    // ------------------------------------------------------------------
    // 4. Codex CLI uses shared MCP server (Progressive Disclosure + save)
    // ------------------------------------------------------------------
    const initRes = handleJsonRpcRequest(engine.store, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2025-03-26" },
    });
    expect((initRes?.result as { serverInfo: { name: string } }).serverInfo.name).toBe("ai-mem");

    const saveRes = handleJsonRpcRequest(engine.store, {
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "mem_save",
        arguments: {
          cwd: repoDir,
          harness: "codex-cli",
          type: "decision",
          title: "Retain HS256 fallback behind ALLOW_LEGACY_JWT flag",
          narrative: "Agreed to keep legacy HS256 verification gated behind ALLOW_LEGACY_JWT=1 until v2.4.",
          files: ["src/auth/verify.ts"],
        },
      },
    });
    const savedPayload = JSON.parse(
      (saveRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { saved: boolean; id: number };
    expect(savedPayload.saved).toBe(true);

    // Search -> Timeline -> Get
    const searchRes = handleJsonRpcRequest(engine.store, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "mem_search",
        arguments: { cwd: repoDir, query: "RS256" },
      },
    });
    const searchPayload = JSON.parse(
      (searchRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { results: Array<{ id: number; harness: string }> };
    expect(searchPayload.results.length).toBeGreaterThanOrEqual(1);

    const timelineRes = handleJsonRpcRequest(engine.store, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "mem_timeline",
        arguments: { anchor: savedPayload.id, depth_before: 5, depth_after: 5 },
      },
    });
    const timelinePayload = JSON.parse(
      (timelineRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { timeline: Array<{ harness: string }> };
    const harnessesInTimeline = new Set(timelinePayload.timeline.map((t) => t.harness));
    expect(harnessesInTimeline.has("claude-code")).toBe(true);
    expect(harnessesInTimeline.has("antigravity")).toBe(true);
    expect(harnessesInTimeline.has("codex-cli")).toBe(true);

    const getRes = handleJsonRpcRequest(engine.store, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: {
        name: "mem_get",
        arguments: { ids: [savedPayload.id] },
      },
    });
    const getPayload = JSON.parse(
      (getRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { observations: Array<{ narrative: string }> };
    expect(getPayload.observations[0]?.narrative).toContain("ALLOW_LEGACY_JWT=1");

    // ------------------------------------------------------------------
    // 5. Developer switches to Pi -> inherits Codex decision & adds Pi observation
    // ------------------------------------------------------------------
    const piStart = parseHookInput("pi", {
      event: "session_start",
      session_id: "pi-session-1",
      cwd: repoDir,
    });
    const piStartResult = await engine.ingestEvent(piStart.event!);
    const piStartOut = formatHookOutput(
      "pi",
      piStart.rawEventName,
      piStartResult.context?.rendered,
      piStartResult.context?.userBanner
    ) as { additionalContext: string; userBanner: string };
    expect(piStartOut.additionalContext).toContain("ALLOW_LEGACY_JWT");
    expect(piStartOut.userBanner).toContain("ai-mem");

    const piEdit = parseHookInput("pi", {
      event: "tool_result",
      session_id: "pi-session-1",
      cwd: repoDir,
      tool_name: "edit",
      tool_call_id: "pi_edit_1",
      tool_input: { path: join(repoDir, "src/auth/verify.ts") },
      content: [{ type: "text", text: "Added JWKS cache metrics" }],
    });
    await engine.ingestEvent(piEdit.event!);

    const piStop = parseHookInput("pi", {
      event: "agent_end",
      session_id: "pi-session-1",
      cwd: repoDir,
    });
    await engine.ingestEvent(piStop.event!, { flushSync: true });

    const piTimelineRes = handleJsonRpcRequest(engine.store, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: {
        name: "mem_timeline",
        arguments: { anchor: savedPayload.id, depth_before: 5, depth_after: 5 },
      },
    });
    const piTimelinePayload = JSON.parse(
      (piTimelineRes?.result as { content: Array<{ text: string }> }).content[0]!.text
    ) as { timeline: Array<{ harness: string }> };
    const allHarnesses = new Set(piTimelinePayload.timeline.map((t) => t.harness));
    expect(allHarnesses.has("pi")).toBe(true);

    engine.close();
  });

  test("drains inbox drop-files written by sandboxed hooks", async () => {
    const homeDir = makeTempDir("ai-mem-inbox-");
    const repoDir = makeTempDir("ai-mem-inbox-repo-");
    const config = getDefaultConfig(homeDir);
    config.observer.provider = "heuristic";

    const parsed = parseHookInput("codex-cli", {
      session_id: "cx-sandbox",
      cwd: repoDir,
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      tool_input: { file_path: join(repoDir, "src/cache.ts") },
    });
    const stop = parseHookInput("codex-cli", {
      session_id: "cx-sandbox",
      cwd: repoDir,
      hook_event_name: "Stop",
    });

    spoolEventToInbox(config, parsed.event!);
    spoolEventToInbox(config, stop.event!);

    const engine = new MemoryEngine(config);
    const drained = await engine.drainInbox();
    expect(drained).toBe(2);

    const stats = engine.store.getStats();
    expect(stats.observations).toBe(1);
    expect(stats.handoffs).toBe(1);
    engine.close();
  });

  test("daemon HTTP handler serves Health, Viewer HTML, API, and Streamable HTTP MCP", async () => {
    const homeDir = makeTempDir("ai-mem-daemon-");
    const repoDir = makeTempDir("ai-mem-daemon-repo-");
    const config = getDefaultConfig(homeDir);
    config.observer.provider = "heuristic";
    const engine = new MemoryEngine(config);
    const mcpHandler = createStreamableHttpMcpHandler(engine.store);
    const fetchHandler = createDaemonFetchHandler(engine, mcpHandler);

    try {
      const healthRes = await fetchHandler(new Request("http://localhost/health"));
      expect(healthRes.ok).toBe(true);
      const health = (await healthRes.json()) as { ok: boolean };
      expect(health.ok).toBe(true);

      const viewerRes = await fetchHandler(new Request("http://localhost/"));
      expect(viewerRes.ok).toBe(true);
      const html = await viewerRes.text();
      expect(html).toContain("ai-mem");
      expect(html).toContain("EventSource('/api/stream')");

      const saveRes = await fetchHandler(
        new Request("http://localhost/api/observations", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            cwd: repoDir,
            harness: "claude-code",
            type: "decision",
            title: "Use WAL SQLite for local memory",
            narrative: "Avoids Docker or Chroma server dependencies.",
          }),
        })
      );
      expect(saveRes.status).toBe(201);

      const searchRes = await fetchHandler(
        new Request(`http://localhost/api/search?q=SQLite&cwd=${encodeURIComponent(repoDir)}`)
      );
      const rows = (await searchRes.json()) as Array<{ title: string }>;
      expect(rows[0]?.title).toContain("WAL SQLite");

      const mcpRes = await fetchHandler(
        new Request("http://localhost/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "tools/list" }),
        })
      );
      expect(mcpRes.ok).toBe(true);
      const mcpJson = (await mcpRes.json()) as { result: { tools: Array<{ name: string }> } };
      expect(mcpJson.result.tools.map((t) => t.name)).toEqual([
        "mem_handoff",
        "mem_search",
        "mem_timeline",
        "mem_get",
        "mem_save",
      ]);
    } finally {
      engine.close();
    }
  });

  test("CLI subprocess handles hook stdin/stdout and stdio MCP JSON-RPC end-to-end", async () => {
    const homeDir = makeTempDir("ai-mem-cli-");
    const repoDir = makeTempDir("ai-mem-cli-repo-");
    const cliEntry = join(import.meta.dir, "..", "packages", "cli", "src", "index.ts");
    const env = {
      ...process.env,
      AI_MEM_HOME: homeDir,
      AI_MEM_PORT: "1",
      AI_MEM_OBSERVER_PROVIDER: "heuristic",
    };

    // 1. Pipe Claude Code PostToolUse + Stop into CLI
    const runHook = (harness: string, event: string, payload: Record<string, unknown>) => {
      const proc = Bun.spawnSync(["bun", cliEntry, "hook", harness, event], {
        stdin: Buffer.from(JSON.stringify(payload)),
        stdout: "pipe",
        stderr: "pipe",
        env,
      });
      expect(proc.exitCode).toBe(0);
      return JSON.parse(new TextDecoder().decode(proc.stdout).trim()) as Record<string, unknown>;
    };

    runHook("claude-code", "UserPromptSubmit", {
      session_id: "cli-cc-1",
      cwd: repoDir,
      hook_event_name: "UserPromptSubmit",
      prompt: "Implement Redis rate limiter",
    });
    runHook("claude-code", "PostToolUse", {
      session_id: "cli-cc-1",
      cwd: repoDir,
      hook_event_name: "PostToolUse",
      tool_name: "Edit",
      tool_input: { file_path: join(repoDir, "src/ratelimit.ts") },
    });
    runHook("claude-code", "Stop", {
      session_id: "cli-cc-1",
      cwd: repoDir,
      hook_event_name: "Stop",
    });

    // 2. Pipe Antigravity SessionStart into CLI -> receives camelCase injectSteps!
    const agyOut = runHook("antigravity", "SessionStart", {
      conversationId: "cli-agy-1",
      cwd: repoDir,
      hookEventName: "SessionStart",
    }) as { injectSteps: Array<{ systemMessage: { systemMessage: string } }> };
    expect(agyOut.injectSteps[0]?.systemMessage.systemMessage).toContain("Implement Redis rate limiter");

    // 3. Pipe stdio MCP JSON-RPC initialize + tools/call(mem_handoff) into CLI
    const mcpLines = [
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }),
      JSON.stringify({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "mem_handoff", arguments: { cwd: repoDir } },
      }),
    ].join("\n") + "\n";

    const mcpProc = Bun.spawnSync(["bun", cliEntry, "mcp"], {
      stdin: Buffer.from(mcpLines),
      stdout: "pipe",
      stderr: "pipe",
      env,
    });
    expect(mcpProc.exitCode).toBe(0);
    const responses = new TextDecoder()
      .decode(mcpProc.stdout)
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as { id: number; result: Record<string, unknown> });

    expect(responses.length).toBe(2);
    const handoffText = (responses[1]!.result.content as Array<{ text: string }>)[0]!.text;
    expect(handoffText).toContain("Implement Redis rate limiter");
    expect(handoffText).toContain("claude-code");
  });
});
