import type {
  AiMemConfig,
  FileAction,
  HandoffCard,
  HarnessName,
  ObservationFile,
  ObservationType,
  ObserverProviderName,
  RawEventRecord,
} from "@ai-mem/core";

export interface SynthesizedObservation {
  type: ObservationType;
  title: string;
  narrative: string;
  facts: string[];
  concepts: string[];
  files: ObservationFile[];
}

export interface SynthesisResult {
  observations: SynthesizedObservation[];
  handoff: {
    goal: string;
    completed: string[];
    blockers: string[];
    decisions: string[];
    touchedFiles: string[];
  } | null;
  providerUsed: string;
}

function summarizeCommand(args?: Record<string, unknown>): string {
  if (!args) return "";
  const cmd = args.command ?? args.CommandLine ?? args.cmd;
  return typeof cmd === "string" ? cmd.trim().slice(0, 140) : "";
}

function isTestCommand(cmd: string): boolean {
  return /\b(test|pytest|vitest|jest|cargo test|go test|bun test|npm test|rspec|unittest)\b/i.test(cmd);
}

function isBuildCommand(cmd: string): boolean {
  return /\b(build|tsc|typecheck|lint|eslint|cargo check|cargo build|compile)\b/i.test(cmd);
}

function looksLikeFailure(event: RawEventRecord): boolean {
  if (event.payload.toolError) return true;
  const out = event.payload.toolResult ?? "";
  return /\b(FAIL|FAILED|Error:|AssertionError|exit status [1-9]|exited with code [1-9])\b/.test(out);
}

function extractConcepts(text: string, files: string[]): string[] {
  const concepts = new Set<string>();
  const keywords = [
    "auth",
    "jwt",
    "oauth",
    "sqlite",
    "database",
    "migration",
    "api",
    "mcp",
    "hook",
    "test",
    "build",
    "refactor",
    "bugfix",
    "docker",
    "cache",
    "performance",
    "security",
    "ui",
    "cli",
    "daemon",
    "git",
  ];
  const lower = `${text} ${files.join(" ")}`.toLowerCase();
  for (const kw of keywords) {
    if (lower.includes(kw)) concepts.add(kw);
  }
  return Array.from(concepts).slice(0, 8);
}

/**
 * Deterministic zero-LLM observer & handoff synthesizer.
 * Works out of the box with zero API keys, and acts as an automatic fallback
 * whenever an LLM provider is unavailable or times out.
 */
export function synthesizeHeuristically(
  events: RawEventRecord[],
  existingHandoff: HandoffCard | null
): SynthesisResult {
  if (events.length === 0) {
    return { observations: [], handoff: null, providerUsed: "heuristic" };
  }

  const prompts: string[] = [];
  const fileMap = new Map<string, FileAction>();
  const modifiedFiles = new Set<string>();
  const commands: Array<{ cmd: string; failed: boolean; error?: string; snippet?: string }> = [];
  const gitOps: string[] = [];

  for (const ev of events) {
    if (ev.payload.prompt) {
      prompts.push(ev.payload.prompt.trim());
    }
    for (const f of ev.payload.files ?? []) {
      const prev = fileMap.get(f.path);
      // Prefer write actions over read actions
      if (!prev || prev === "read") {
        fileMap.set(f.path, f.action);
      }
      if (f.action !== "read") {
        modifiedFiles.add(f.path);
      }
    }
    if (ev.canonicalTool === "shell.exec" || ev.canonicalTool === "git.op") {
      const cmd = summarizeCommand(ev.payload.toolArgs);
      if (cmd) {
        const failed = looksLikeFailure(ev);
        commands.push({
          cmd,
          failed,
          error: ev.payload.toolError,
          snippet: ev.payload.toolResult?.slice(0, 260),
        });
        if (ev.canonicalTool === "git.op") {
          gitOps.push(cmd);
        }
      }
    }
  }

  const allFiles = Array.from(fileMap.entries()).map(([filePath, action]) => ({ filePath, action }));
  const modifiedList = Array.from(modifiedFiles);
  const failedCommands = commands.filter((c) => c.failed);
  const passedTests = commands.filter((c) => !c.failed && (isTestCommand(c.cmd) || isBuildCommand(c.cmd)));
  const lastPrompt = prompts[prompts.length - 1] ?? "";

  const observations: SynthesizedObservation[] = [];

  // Only emit an observation when meaningful work happened (edits, commands, git ops, or explicit prompt + reads)
  const hasMeaningfulWork =
    modifiedList.length > 0 || commands.length > 0 || (lastPrompt.length > 20 && allFiles.length > 0);

  if (hasMeaningfulWork) {
    let type: ObservationType = "discovery";
    if (failedCommands.length > 0 && modifiedList.length > 0) {
      type = "bugfix";
    } else if (passedTests.length > 0 && modifiedList.length > 0) {
      type = "bugfix";
    } else if (modifiedList.length >= 3) {
      type = "refactor";
    } else if (/\b(decid|architect|design|use |choose |switch to)\b/i.test(lastPrompt)) {
      type = "decision";
    } else if (failedCommands.length > 0) {
      type = "gotcha";
    } else if (modifiedList.length > 0) {
      type = "refactor";
    }

    const title = buildHeuristicTitle(lastPrompt, modifiedList, commands, gitOps);
    const facts: string[] = [];
    if (lastPrompt) facts.push(`User goal: ${lastPrompt.slice(0, 180)}`);
    if (modifiedList.length > 0) {
      facts.push(`Modified files: ${modifiedList.slice(0, 8).join(", ")}`);
    }
    for (const op of gitOps.slice(0, 3)) {
      facts.push(`Git operation: \`${op}\``);
    }
    for (const c of passedTests.slice(-2)) {
      facts.push(`Verification passed: \`${c.cmd}\``);
    }
    for (const c of failedCommands.slice(-2)) {
      facts.push(`Command failed: \`${c.cmd}\`${c.error ? ` (${c.error})` : ""}`);
    }

    const narrativeParts: string[] = [];
    if (lastPrompt) narrativeParts.push(`Prompt: ${lastPrompt.slice(0, 300)}`);
    if (modifiedList.length > 0) {
      narrativeParts.push(`Updated ${modifiedList.length} file(s): ${modifiedList.join(", ")}.`);
    }
    if (commands.length > 0) {
      narrativeParts.push(
        `Executed ${commands.length} command(s): ${commands
          .slice(-4)
          .map((c) => `${c.cmd} [${c.failed ? "FAILED" : "OK"}]`)
          .join("; ")}.`
      );
    }
    if (failedCommands[0]?.snippet) {
      narrativeParts.push(`Failure excerpt: ${failedCommands[0].snippet}`);
    }

    observations.push({
      type,
      title,
      narrative: narrativeParts.join("\n"),
      facts,
      concepts: extractConcepts(`${lastPrompt} ${title}`, modifiedList),
      files: allFiles.slice(0, 20),
    });
  }

  // Synthesize rolling Live Handoff Card
  const goal =
    (lastPrompt && lastPrompt.slice(0, 200)) ||
    existingHandoff?.goal ||
    (modifiedList.length > 0 ? `Working on ${modifiedList.slice(0, 3).join(", ")}` : "");

  const completed = [...(existingHandoff?.completed ?? [])];
  if (modifiedList.length > 0) {
    completed.push(`Updated ${modifiedList.slice(0, 4).join(", ")}`);
  }
  if (passedTests.length > 0) {
    completed.push(`Passed \`${passedTests[passedTests.length - 1]!.cmd}\``);
  }
  if (gitOps.length > 0) {
    completed.push(`Ran \`${gitOps[gitOps.length - 1]}\``);
  }

  // Blockers: replace with latest failures, or clear when tests pass without subsequent failures
  let blockers = [...(existingHandoff?.blockers ?? [])];
  if (failedCommands.length > 0) {
    blockers = failedCommands
      .slice(-3)
      .map((c) => `Failing \`${c.cmd}\`${c.error ? `: ${c.error}` : ""}`);
  } else if (passedTests.length > 0) {
    blockers = [];
  }

  const decisions = [...(existingHandoff?.decisions ?? [])];
  const touchedFiles = Array.from(
    new Set([...modifiedList, ...(existingHandoff?.touchedFiles ?? [])])
  ).slice(0, 12);

  const handoff = goal
    ? {
        goal,
        completed: Array.from(new Set(completed)).slice(-5),
        blockers,
        decisions: decisions.slice(-5),
        touchedFiles,
      }
    : null;

  return {
    observations,
    handoff,
    providerUsed: "heuristic",
  };
}

function buildHeuristicTitle(
  prompt: string,
  modifiedFiles: string[],
  commands: Array<{ cmd: string; failed: boolean }>,
  gitOps: string[]
): string {
  if (prompt) {
    const firstLine = prompt.split("\n")[0]!.trim();
    if (firstLine.length <= 96) return firstLine;
    return `${firstLine.slice(0, 93)}...`;
  }
  if (gitOps.length > 0) {
    return `Git: ${gitOps[gitOps.length - 1]!.slice(0, 80)}`;
  }
  if (modifiedFiles.length > 0) {
    const failed = commands.some((c) => c.failed);
    const prefix = failed ? "WIP (failing check):" : "Updated";
    return `${prefix} ${modifiedFiles.slice(0, 3).join(", ")}`;
  }
  if (commands.length > 0) {
    const last = commands[commands.length - 1]!;
    return `${last.failed ? "Failed" : "Ran"}: ${last.cmd.slice(0, 75)}`;
  }
  return "Session activity observed";
}

function resolveProvider(config: AiMemConfig): ObserverProviderName {
  const configured = config.observer.provider;
  if (configured !== "auto") return configured;
  if (process.env.GEMINI_API_KEY) return "gemini";
  if (process.env.OPENAI_API_KEY) return "openai";
  if (process.env.ANTHROPIC_API_KEY) return "anthropic";
  return "heuristic";
}

function buildCompressionPrompt(
  harness: HarnessName,
  events: RawEventRecord[],
  existingHandoff: HandoffCard | null
): string {
  const compactEvents = events.slice(-25).map((e) => ({
    type: e.eventType,
    tool: e.canonicalTool,
    prompt: e.payload.prompt?.slice(0, 300),
    files: e.payload.files?.slice(0, 8),
    cmd: summarizeCommand(e.payload.toolArgs),
    error: e.payload.toolError,
    resultExcerpt: e.payload.toolResult?.slice(0, 350),
  }));

  return `You are a concise engineering memory compressor for a multi-agent coding system (Claude Code, Codex CLI, Antigravity CLI).
Analyze the following tool events from harness "${harness}" and return ONLY valid JSON with shape:
{
  "observations": [
    {
      "type": "decision" | "bugfix" | "discovery" | "refactor" | "convention" | "gotcha" | "note",
      "title": "short 8-14 word summary",
      "narrative": "2-4 sentences explaining what changed, why, and outcome",
      "facts": ["atomic bullet fact"],
      "concepts": ["lowercase-tag"],
      "files": [{"filePath": "repo/rel/path", "action": "read|modified|created|deleted"}]
    }
  ],
  "handoff": {
    "goal": "current active engineering goal in 1 sentence",
    "completed": ["key completed milestones"],
    "blockers": ["current failing tests or open issues; empty array if resolved"],
    "decisions": ["active architectural constraints/decisions"],
    "touchedFiles": ["repo/rel/path"]
  }
}

Existing handoff state:
${JSON.stringify(existingHandoff ?? null)}

New events:
${JSON.stringify(compactEvents)}`;
}

async function callLlmProvider(
  provider: ObserverProviderName,
  config: AiMemConfig,
  prompt: string
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    if (provider === "gemini" && process.env.GEMINI_API_KEY) {
      const model = config.observer.model || "gemini-2.5-flash-lite";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: { responseMimeType: "application/json", temperature: 0.1 },
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      return data.candidates?.[0]?.content?.parts?.[0]?.text ?? null;
    }

    if (provider === "openai" && process.env.OPENAI_API_KEY) {
      const model = config.observer.model || "gpt-4.1-mini";
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: "json_object" },
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      return data.choices?.[0]?.message?.content ?? null;
    }

    if (provider === "anthropic" && process.env.ANTHROPIC_API_KEY) {
      const model = config.observer.model || "claude-haiku-4-5";
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": process.env.ANTHROPIC_API_KEY,
          "anthropic-version": "2023-06-01",
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          max_tokens: 1024,
          messages: [{ role: "user", content: prompt }],
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        content?: Array<{ text?: string }>;
      };
      return data.content?.[0]?.text ?? null;
    }

    if (provider === "ollama") {
      const model = config.observer.model || "llama3.2";
      const res = await fetch(`${config.observer.ollamaUrl}/api/generate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({ model, prompt, format: "json", stream: false }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { response?: string };
      return data.response ?? null;
    }

    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function synthesizeEvents(
  config: AiMemConfig,
  harness: HarnessName,
  events: RawEventRecord[],
  existingHandoff: HandoffCard | null
): Promise<SynthesisResult> {
  const provider = resolveProvider(config);
  if (provider === "heuristic") {
    return synthesizeHeuristically(events, existingHandoff);
  }

  const prompt = buildCompressionPrompt(harness, events, existingHandoff);
  const rawJson = await callLlmProvider(provider, config, prompt);
  if (!rawJson) {
    return synthesizeHeuristically(events, existingHandoff);
  }

  try {
    const cleaned = rawJson.replace(/^```json\s*/i, "").replace(/```$/i, "").trim();
    const parsed = JSON.parse(cleaned) as Partial<SynthesisResult>;
    if (!Array.isArray(parsed.observations)) {
      return synthesizeHeuristically(events, existingHandoff);
    }
    return {
      observations: parsed.observations.filter((o) => o && o.title && o.narrative),
      handoff: parsed.handoff ?? null,
      providerUsed: provider,
    };
  } catch {
    return synthesizeHeuristically(events, existingHandoff);
  }
}
