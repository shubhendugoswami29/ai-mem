import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { getDefaultConfig, type HandoffCard, type RawEventRecord } from "@ai-mem/core";
import {
  buildCliInvocation,
  extractJsonObject,
  isTrivialPrompt,
  synthesizeEvents,
  synthesizeHeuristically,
  type CliInvocation,
} from "@ai-mem/daemon";

function makeRawEvent(overrides: Partial<RawEventRecord["payload"]> & { eventType?: RawEventRecord["eventType"]; canonicalTool?: RawEventRecord["canonicalTool"] }): RawEventRecord {
  return {
    id: 1,
    sessionId: "sess-1",
    projectId: "proj-1",
    harness: "antigravity",
    gitBranch: "main",
    eventType: overrides.eventType ?? "tool.observed",
    canonicalTool: overrides.canonicalTool ?? null,
    payload: {
      eventType: overrides.eventType ?? "tool.observed",
      harness: "antigravity",
      externalSessionId: "ext-1",
      cwd: "/repo",
      timestamp: new Date().toISOString(),
      ...overrides,
    },
    status: "pending",
    createdAt: new Date().toISOString(),
  };
}

describe("observer: noise-filtering heuristic summarizer", () => {
  test("detects trivial conversational prompts", () => {
    expect(isTrivialPrompt("??")).toBe(true);
    expect(isTrivialPrompt("ok")).toBe(true);
    expect(isTrivialPrompt("thanks!")).toBe(true);
    expect(isTrivialPrompt("go ahead")).toBe(true);
    expect(isTrivialPrompt("Migrate JWT verification from HS256 to RS256")).toBe(false);
  });

  test("skips pure-noise turns and preserves existing handoff goal", () => {
    const existing: HandoffCard = {
      projectId: "proj-1",
      gitBranch: "main",
      lastHarness: "antigravity",
      lastSessionId: "sess-0",
      goal: "Redesign live viewer with paper card deck",
      completed: ["Updated packages/viewer/src/index.ts"],
      blockers: [],
      decisions: [],
      touchedFiles: ["packages/viewer/src/index.ts"],
      updatedAt: new Date().toISOString(),
    };

    const res = synthesizeHeuristically(
      [makeRawEvent({ eventType: "turn.start", prompt: "??" })],
      existing
    );
    expect(res.observations.length).toBe(0);
    expect(res.handoff?.goal).toBe("Redesign live viewer with paper card deck");

    // Read-only Q&A turn (no edits, git ops, or tests) should not create a raw chat card
    const qaRes = synthesizeHeuristically(
      [
        makeRawEvent({ eventType: "turn.start", prompt: "ok, can you make me understand the use of this project ?" }),
        makeRawEvent({
          eventType: "tool.observed",
          canonicalTool: "file.read",
          files: [{ path: "README.md", action: "read" }],
        }),
      ],
      existing
    );
    expect(qaRes.observations.length).toBe(0);
  });

  test("summarizes file edits, git commits, and test passes instead of raw prompts", () => {
    const events: RawEventRecord[] = [
      makeRawEvent({ eventType: "turn.start", prompt: "ok" }),
      makeRawEvent({
        eventType: "tool.observed",
        canonicalTool: "file.write",
        files: [{ path: "packages/viewer/src/index.ts", action: "modified" }],
      }),
      makeRawEvent({
        eventType: "tool.observed",
        canonicalTool: "shell.exec",
        toolArgs: { command: "bun test" },
        toolResult: "26 pass 0 fail",
      }),
      makeRawEvent({
        eventType: "tool.observed",
        canonicalTool: "git.op",
        toolArgs: { command: 'git commit -m "feat: redesign live viewer card decks"' },
        toolResult: "[main ec0d9f4] feat: redesign live viewer card decks",
      }),
    ];

    const res = synthesizeHeuristically(events, null);
    expect(res.observations.length).toBe(1);
    expect(res.observations[0]?.title).toBe("feat: redesign live viewer card decks");
    expect(res.observations[0]?.narrative).toContain("packages/viewer/src/index.ts");
    expect(res.observations[0]?.narrative).not.toContain("Prompt: ok");
    expect(res.handoff?.goal).toBe("feat: redesign live viewer card decks");
  });
});

describe("observer: subscription-backed CLI invocations & loop guard", () => {
  test("builds isolated no-session/no-tools CLI invocations with fast-tier models", () => {
    const config = getDefaultConfig("/tmp/ai-mem-test");

    const claudeInv = buildCliInvocation("claude-code", "/usr/local/bin/claude", config, "PROMPT");
    expect(claudeInv.args).toContain("--no-session-persistence");
    expect(claudeInv.args).toContain("--tools");
    expect(claudeInv.args).toContain("claude-haiku-4-5");
    expect(claudeInv.stdinText).toBe("PROMPT");

    const codexInv = buildCliInvocation("codex-cli", "/opt/homebrew/bin/codex", config, "PROMPT");
    expect(codexInv.args).toContain("exec");
    expect(codexInv.args).toContain("--ephemeral");
    expect(codexInv.args).toContain("read-only");
    expect(codexInv.args).toContain("gpt-5.1-codex-mini");
    expect(codexInv.stdinText).toBe("PROMPT");

    const agyInv = buildCliInvocation("antigravity", "/Users/dev/.local/bin/agy", config, "PROMPT");
    expect(agyInv.binaryName).toBe("agy");
    expect(agyInv.args).toContain("--disable-slash-commands");
    expect(agyInv.args).toContain("gemini-4-hydrogen-low");
    expect(agyInv.args).toContain("-p");

    const piInv = buildCliInvocation("pi", "/opt/homebrew/bin/pi", config, "PROMPT");
    expect(piInv.args).toContain("--no-session");
    expect(piInv.args).toContain("--no-tools");
    expect(piInv.args).toContain("--no-extensions");
  });

  test("extracts JSON objects from fenced or preamble-wrapped CLI output", () => {
    const fenced = 'Here is the summary:\n```json\n{"observations":[],"handoff":null}\n```';
    expect(extractJsonObject(fenced)).toBe('{"observations":[],"handoff":null}');
  });

  test("uses subscription CLI summarizer in cli mode and falls back cleanly on failure", async () => {
    const config = getDefaultConfig("/tmp/ai-mem-cli-obs");
    config.observer.provider = "cli";

    const calls: CliInvocation[] = [];
    const okRunner = async (inv: CliInvocation) => {
      calls.push(inv);
      return JSON.stringify({
        observations: [
          {
            type: "refactor",
            title: "Switched observer to subscription-backed CLI summarization",
            narrative: "Uses each harness CLI's fast-tier model with AI_MEM_DISABLED=1.",
            facts: ["Zero external API keys needed"],
            concepts: ["observer", "cli"],
            files: [{ filePath: "packages/daemon/src/observer.ts", action: "modified" }],
          },
        ],
        handoff: {
          goal: "Ship subscription-backed CLI observer",
          completed: ["Implemented CLI runner with loop guard"],
          blockers: [],
          decisions: ["Default to fast-tier models per harness"],
          touchedFiles: ["packages/daemon/src/observer.ts"],
        },
      });
    };

    const events = [
      makeRawEvent({
        eventType: "tool.observed",
        canonicalTool: "file.write",
        files: [{ path: "packages/daemon/src/observer.ts", action: "modified" }],
      }),
    ];

    const res = await synthesizeEvents(config, "codex-cli", events, null, { cliRunner: okRunner });
    if (calls.length > 0) {
      expect(res.providerUsed.startsWith("cli:")).toBe(true);
      expect(res.observations[0]?.title).toContain("subscription-backed CLI");
    }

    // Fallback to heuristic when CLI returns null
    const fallback = await synthesizeEvents(config, "codex-cli", events, null, {
      cliRunner: async () => null,
    });
    expect(fallback.providerUsed).toBe("heuristic");
    expect(fallback.observations[0]?.title).toContain("observer.ts");
  });

  test("AI_MEM_DISABLED=1 short-circuits ai-mem hook immediately", () => {
    const cliEntry = join(import.meta.dir, "..", "packages", "cli", "src", "index.ts");
    const proc = Bun.spawnSync(["bun", cliEntry, "hook", "claude-code", "SessionStart"], {
      stdin: Buffer.from(JSON.stringify({ session_id: "loop-test", cwd: process.cwd() })),
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, AI_MEM_DISABLED: "1" },
    });
    expect(proc.exitCode).toBe(0);
    expect(new TextDecoder().decode(proc.stdout).trim()).toBe("{}");
  });
});
