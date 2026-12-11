import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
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

export interface CliInvocation {
  harness: HarnessName;
  binaryName: string;
  binaryPath: string;
  model?: string;
  args: string[];
  stdinText?: string;
}

export type CliRunner = (invocation: CliInvocation, timeoutMs: number) => Promise<string | null>;

const DEFAULT_CLI_MODELS: Record<HarnessName, string> = {
  "claude-code": "claude-haiku-4-5",
  "codex-cli": "gpt-5.1-codex-mini",
  antigravity: "gemini-4-hydrogen-low",
  pi: "",
};

const HARNESS_CLI_BINARY: Record<HarnessName, string> = {
  "claude-code": "claude",
  "codex-cli": "codex",
  antigravity: "agy",
  pi: "pi",
};

const TRIVIAL_PROMPT_RX =
  /^(?:[?!.\s]+|(?:ok+|okay|yes|yeah|yep|yup|no|nope|sure|thanks|thank you|thx|ty|cool|great|nice|awesome|lgtm|done|continue|proceed|go ahead|do it|push|commit|retry|try again|please|pls|hi|hello|hey)[!?.:\s]*)$/i;

export function isTrivialPrompt(prompt?: string): boolean {
  if (!prompt) return true;
  const trimmed = prompt.trim();
  if (!trimmed) return true;
  if (TRIVIAL_PROMPT_RX.test(trimmed)) return true;
  const alphaNum = trimmed.replace(/[^a-zA-Z0-9]/g, "");
  return alphaNum.length < 8;
}

function cleanPromptText(prompt: string): string {
  return prompt.replace(/\s+/g, " ").trim();
}

function extractGitCommitMessage(gitOps: string[]): string | null {
  for (let i = gitOps.length - 1; i >= 0; i--) {
    const cmd = gitOps[i]!;
    const match = cmd.match(/git\s+commit\b[\s\S]*?(?:-m|--message)\s+["']([^"']+)["']/);
    if (match?.[1]?.trim()) {
      return match[1].trim();
    }
  }
  return null;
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
    "pi",
    "updater",
  ];
  const lower = `${text} ${files.join(" ")}`.toLowerCase();
  for (const kw of keywords) {
    if (lower.includes(kw)) concepts.add(kw);
  }
  return Array.from(concepts).slice(0, 8);
}

function formatFileShortList(files: string[], max = 3): string {
  if (files.length === 0) return "";
  const names = files.slice(0, max).map((f) => basename(f));
  const extra = files.length > max ? ` (+${files.length - max} more)` : "";
  return `${names.join(", ")}${extra}`;
}

/**
 * Deterministic zero-LLM observer & handoff synthesizer.
 * Filters out trivial conversational prompts ("??", "ok", "thanks") and summarizes
 * concrete engineering actions (modified files, git commits, test/build results).
 */
export function synthesizeHeuristically(
  events: RawEventRecord[],
  existingHandoff: HandoffCard | null
): SynthesisResult {
  if (events.length === 0) {
    return { observations: [], handoff: null, providerUsed: "heuristic" };
  }

  const meaningfulPrompts: string[] = [];
  const fileMap = new Map<string, FileAction>();
  const modifiedFiles = new Set<string>();
  const commands: Array<{ cmd: string; failed: boolean; error?: string; snippet?: string }> = [];
  const gitOps: string[] = [];

  for (const ev of events) {
    if (ev.payload.prompt) {
      const cleaned = cleanPromptText(ev.payload.prompt);
      if (!isTrivialPrompt(cleaned)) {
        meaningfulPrompts.push(cleaned);
      }
    }
    for (const f of ev.payload.files ?? []) {
      const prev = fileMap.get(f.path);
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
  const lastMeaningfulPrompt = meaningfulPrompts[meaningfulPrompts.length - 1] ?? "";
  const commitMsg = extractGitCommitMessage(gitOps);

  const observations: SynthesizedObservation[] = [];

  // Only emit an observation when concrete engineering work happened (edits, git ops, or test/build runs)
  // Never store read-only Q&A chats as raw observation cards
  const hasMeaningfulWork =
    modifiedList.length > 0 ||
    gitOps.length > 0 ||
    failedCommands.length > 0 ||
    passedTests.length > 0;

  if (hasMeaningfulWork) {
    let type: ObservationType = "discovery";
    if (failedCommands.length > 0 && modifiedList.length > 0) {
      type = "bugfix";
    } else if (passedTests.length > 0 && modifiedList.length > 0) {
      type = "bugfix";
    } else if (modifiedList.length >= 3) {
      type = "refactor";
    } else if (/\b(decid|architect|design|use |choose |switch to)\b/i.test(lastMeaningfulPrompt)) {
      type = "decision";
    } else if (failedCommands.length > 0) {
      type = "gotcha";
    } else if (modifiedList.length > 0) {
      type = "refactor";
    }

    const title = buildHeuristicTitle(
      lastMeaningfulPrompt,
      modifiedList,
      commands,
      gitOps,
      passedTests,
      failedCommands,
      commitMsg
    );

    const facts: string[] = [];
    if (commitMsg) facts.push(`Commit: ${commitMsg}`);
    if (modifiedList.length > 0) {
      facts.push(`Modified files: ${modifiedList.slice(0, 8).join(", ")}`);
    } else if (allFiles.length > 0) {
      facts.push(`Inspected files: ${allFiles.slice(0, 6).map((f) => f.filePath).join(", ")}`);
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
    if (lastMeaningfulPrompt && !commitMsg) {
      facts.push(`Context: ${lastMeaningfulPrompt.slice(0, 160)}`);
    }

    const narrativeParts: string[] = [];
    if (commitMsg) {
      narrativeParts.push(`Committed change: ${commitMsg}.`);
    }
    if (modifiedList.length > 0) {
      narrativeParts.push(`Updated ${modifiedList.length} file(s): ${modifiedList.join(", ")}.`);
    } else if (allFiles.length > 0) {
      narrativeParts.push(
        `Investigated ${allFiles.length} file(s): ${allFiles.slice(0, 6).map((f) => f.filePath).join(", ")}.`
      );
    }
    if (passedTests.length > 0) {
      narrativeParts.push(
        `Verified with ${passedTests.slice(-2).map((c) => `\`${c.cmd}\``).join(", ")} (passed).`
      );
    }
    if (failedCommands.length > 0) {
      narrativeParts.push(
        `Encountered failure in ${failedCommands.slice(-2).map((c) => `\`${c.cmd}\``).join(", ")}.`
      );
    }
    if (failedCommands[0]?.snippet) {
      narrativeParts.push(`Failure excerpt: ${failedCommands[0].snippet}`);
    }
    if (lastMeaningfulPrompt && narrativeParts.length === 0) {
      narrativeParts.push(`Goal: ${lastMeaningfulPrompt.slice(0, 240)}`);
    }

    observations.push({
      type,
      title,
      narrative: narrativeParts.join("\n"),
      facts,
      concepts: extractConcepts(`${lastMeaningfulPrompt} ${title}`, modifiedList),
      files: allFiles.slice(0, 20),
    });
  }

  // Synthesize rolling Live Handoff Card — never overwrite a valid goal with trivial noise!
  const goal =
    commitMsg ||
    (lastMeaningfulPrompt && lastMeaningfulPrompt.slice(0, 180)) ||
    existingHandoff?.goal ||
    (modifiedList.length > 0 ? `Updated ${formatFileShortList(modifiedList, 3)}` : "");

  const completed = [...(existingHandoff?.completed ?? [])];
  if (commitMsg) {
    completed.push(`Committed: ${commitMsg}`);
  } else if (modifiedList.length > 0) {
    completed.push(`Updated ${formatFileShortList(modifiedList, 4)}`);
  }
  if (passedTests.length > 0) {
    completed.push(`Passed \`${passedTests[passedTests.length - 1]!.cmd}\``);
  }
  if (gitOps.length > 0 && !commitMsg) {
    completed.push(`Ran \`${gitOps[gitOps.length - 1]}\``);
  }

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
  meaningfulPrompt: string,
  modifiedFiles: string[],
  commands: Array<{ cmd: string; failed: boolean }>,
  gitOps: string[],
  passedTests: Array<{ cmd: string; failed: boolean }>,
  failedCommands: Array<{ cmd: string; failed: boolean }>,
  commitMsg: string | null
): string {
  if (commitMsg) {
    return commitMsg.length <= 96 ? commitMsg : `${commitMsg.slice(0, 93)}...`;
  }
  if (modifiedFiles.length > 0) {
    const fileList = formatFileShortList(modifiedFiles, 3);
    if (failedCommands.length > 0) {
      return `WIP (failing check) in ${fileList}`;
    }
    if (passedTests.length > 0) {
      return `Updated & verified ${fileList}`;
    }
    return `Updated ${fileList}`;
  }
  if (gitOps.length > 0) {
    return `Git: ${gitOps[gitOps.length - 1]!.slice(0, 80)}`;
  }
  if (failedCommands.length > 0) {
    return `Failed: ${failedCommands[failedCommands.length - 1]!.cmd.slice(0, 80)}`;
  }
  if (passedTests.length > 0) {
    return `Verified: ${passedTests[passedTests.length - 1]!.cmd.slice(0, 80)}`;
  }
  if (commands.length > 0) {
    const last = commands[commands.length - 1]!;
    return `Ran: ${last.cmd.slice(0, 80)}`;
  }
  return "Engineering activity observed";
}

export function findCliBinary(binaryName: string): string | null {
  const fromPath = Bun.which(binaryName);
  if (fromPath) return fromPath;

  const home = homedir();
  const candidates = [
    join(home, ".local", "bin", binaryName),
    join("/opt/homebrew/bin", binaryName),
    join("/usr/local/bin", binaryName),
    join(home, ".bun", "bin", binaryName),
    join(home, ".npm-global", "bin", binaryName),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

export function detectAvailableCliSummarizers(
  config: AiMemConfig
): Array<{ harness: HarnessName; binaryName: string; binaryPath: string; model: string }> {
  const order: HarnessName[] = ["claude-code", "antigravity", "codex-cli", "pi"];
  const found: Array<{ harness: HarnessName; binaryName: string; binaryPath: string; model: string }> = [];
  for (const h of order) {
    const binaryName = HARNESS_CLI_BINARY[h];
    const binaryPath = findCliBinary(binaryName);
    if (binaryPath) {
      found.push({
        harness: h,
        binaryName,
        binaryPath,
        model: config.observer.cliModels?.[h] || config.observer.model || DEFAULT_CLI_MODELS[h] || "default",
      });
    }
  }
  return found;
}

export function buildCliInvocation(
  targetHarness: HarnessName,
  binaryPath: string,
  config: AiMemConfig,
  prompt: string
): CliInvocation {
  const binaryName = HARNESS_CLI_BINARY[targetHarness];
  const configuredModel =
    config.observer.cliModels?.[targetHarness] ??
    config.observer.model ??
    DEFAULT_CLI_MODELS[targetHarness];
  const model = configuredModel?.trim() || undefined;

  switch (targetHarness) {
    case "claude-code":
      return {
        harness: targetHarness,
        binaryName,
        binaryPath,
        model,
        args: [
          "-p",
          "--no-session-persistence",
          "--tools",
          "",
          "--output-format",
          "text",
          ...(model ? ["--model", model] : []),
        ],
        stdinText: prompt,
      };
    case "codex-cli":
      return {
        harness: targetHarness,
        binaryName,
        binaryPath,
        model,
        args: [
          "exec",
          "--ephemeral",
          "--sandbox",
          "read-only",
          "--color",
          "never",
          ...(model ? ["-m", model] : []),
          "-",
        ],
        stdinText: prompt,
      };
    case "antigravity":
      return {
        harness: targetHarness,
        binaryName,
        binaryPath,
        model,
        args: [
          "--output-format",
          "text",
          "--disable-slash-commands",
          "--print-timeout",
          "25s",
          ...(model ? ["--model", model] : []),
          "-p",
          prompt,
        ],
      };
    case "pi":
      return {
        harness: targetHarness,
        binaryName,
        binaryPath,
        model,
        args: [
          "-p",
          "--no-session",
          "--no-tools",
          "--no-extensions",
          ...(model ? ["--model", model] : []),
          prompt,
        ],
      };
  }
}

export function runCliSummarizer(
  invocation: CliInvocation,
  timeoutMs = 18_000
): Promise<string | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: string | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    try {
      const child = spawn(invocation.binaryPath, invocation.args, {
        cwd: tmpdir(),
        stdio: ["pipe", "pipe", "pipe"],
        env: {
          ...process.env,
          // Hard recursion guard so summarizer CLIs never fire ai-mem hooks
          AI_MEM_DISABLED: "1",
          AI_MEM_NO_UPDATE_CHECK: "1",
        },
      });

      let stdout = "";
      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        finish(null);
      }, timeoutMs);

      child.stdout?.on("data", (chunk) => {
        stdout += String(chunk);
      });
      child.on("error", () => {
        clearTimeout(timer);
        finish(null);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        if (code !== 0 || !stdout.trim()) {
          finish(null);
          return;
        }
        finish(stdout.trim());
      });

      try {
        if (invocation.stdinText !== undefined) {
          child.stdin?.end(invocation.stdinText);
        } else {
          child.stdin?.end();
        }
      } catch {
        // ignore broken pipe
      }
    } catch {
      finish(null);
    }
  });
}

export function extractJsonObject(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  if (cleaned.startsWith("{") && cleaned.endsWith("}")) {
    return cleaned;
  }
  const firstBrace = cleaned.indexOf("{");
  const lastBrace = cleaned.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    return cleaned.slice(firstBrace, lastBrace + 1);
  }
  return null;
}

function buildCompressionPrompt(
  harness: HarnessName,
  events: RawEventRecord[],
  existingHandoff: HandoffCard | null
): string {
  const compactEvents = events.slice(-25).map((e) => ({
    type: e.eventType,
    tool: e.canonicalTool,
    prompt: e.payload.prompt && !isTrivialPrompt(e.payload.prompt) ? e.payload.prompt.slice(0, 300) : undefined,
    files: e.payload.files?.slice(0, 8),
    cmd: summarizeCommand(e.payload.toolArgs),
    error: e.payload.toolError,
    resultExcerpt: e.payload.toolResult?.slice(0, 350),
  }));

  return `You are a concise engineering memory compressor for a multi-agent coding system (Claude Code, Codex CLI, Antigravity CLI, Pi).
Analyze the following tool events from harness "${harness}".
IMPORTANT: Summarize what was engineered, decided, fixed, or verified—NEVER copy raw chat messages or conversational prompts verbatim. If no meaningful engineering work happened, return {"observations": [], "handoff": null}.
Return ONLY valid JSON with shape:
{
  "observations": [
    {
      "type": "decision" | "bugfix" | "discovery" | "refactor" | "convention" | "gotcha" | "note",
      "title": "short 8-14 word engineering summary",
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

function parseSynthesisJson(raw: string, providerUsed: string): SynthesisResult | null {
  const jsonText = extractJsonObject(raw);
  if (!jsonText) return null;
  try {
    const parsed = JSON.parse(jsonText) as Partial<SynthesisResult>;
    if (!Array.isArray(parsed.observations)) return null;
    return {
      observations: parsed.observations.filter((o) => o && o.title && o.narrative),
      handoff: parsed.handoff ?? null,
      providerUsed,
    };
  } catch {
    return null;
  }
}

async function trySubscriptionCliSynthesis(
  config: AiMemConfig,
  activeHarness: HarnessName,
  prompt: string,
  cliRunner: CliRunner
): Promise<SynthesisResult | null> {
  // Prefer the active harness's own CLI first, then fall back to other installed CLIs
  const orderedHarnesses: HarnessName[] = [
    activeHarness,
    ...(["claude-code", "antigravity", "codex-cli", "pi"] as HarnessName[]).filter(
      (h) => h !== activeHarness
    ),
  ];

  for (const targetHarness of orderedHarnesses) {
    const binaryName = HARNESS_CLI_BINARY[targetHarness];
    const binaryPath = findCliBinary(binaryName);
    if (!binaryPath) continue;

    const invocation = buildCliInvocation(targetHarness, binaryPath, config, prompt);
    const raw = await cliRunner(invocation, 30_000);
    if (!raw) continue;

    const parsed = parseSynthesisJson(
      raw,
      `cli:${binaryName}${invocation.model ? `(${invocation.model})` : ""}`
    );
    if (parsed) return parsed;
  }

  return null;
}

export async function synthesizeEvents(
  config: AiMemConfig,
  harness: HarnessName,
  events: RawEventRecord[],
  existingHandoff: HandoffCard | null,
  options: { cliRunner?: CliRunner } = {}
): Promise<SynthesisResult> {
  if (events.length === 0) {
    return { observations: [], handoff: null, providerUsed: "heuristic" };
  }

  const configured = config.observer.provider;
  if (configured === "heuristic") {
    return synthesizeHeuristically(events, existingHandoff);
  }

  const prompt = buildCompressionPrompt(harness, events, existingHandoff);
  const runner = options.cliRunner ?? runCliSummarizer;

  // 1. Explicit "cli" mode OR "auto" mode: prefer user's own authenticated CLI subscription
  if (configured === "cli" || configured === "auto") {
    const cliResult = await trySubscriptionCliSynthesis(config, harness, prompt, runner);
    if (cliResult) return cliResult;
    if (configured === "cli") {
      return synthesizeHeuristically(events, existingHandoff);
    }
  }

  // 2. Direct API provider (explicit or env-key fallback in "auto" mode)
  const apiProvider: ObserverProviderName | null =
    configured !== "auto" && configured !== "cli"
      ? configured
      : process.env.GEMINI_API_KEY
      ? "gemini"
      : process.env.OPENAI_API_KEY
      ? "openai"
      : process.env.ANTHROPIC_API_KEY
      ? "anthropic"
      : null;

  if (apiProvider) {
    const rawJson = await callLlmProvider(apiProvider, config, prompt);
    if (rawJson) {
      const parsed = parseSynthesisJson(rawJson, apiProvider);
      if (parsed) return parsed;
    }
  }

  return synthesizeHeuristically(events, existingHandoff);
}
