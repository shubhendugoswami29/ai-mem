import type { CanonicalEvent, HarnessName } from "@ai-mem/core";
import {
  formatAntigravityHookOutput,
  parseAntigravityHook,
  type AntigravityHookStdin,
} from "./antigravity.ts";
import {
  formatClaudeHookOutput,
  parseClaudeHook,
  type ClaudeHookStdin,
} from "./claude-code.ts";
import {
  formatCodexHookOutput,
  parseCodexHook,
  type CodexHookStdin,
} from "./codex-cli.ts";
import {
  formatPiHookOutput,
  parsePiHook,
  type PiHookStdin,
} from "./pi.ts";

export * from "./normalize.ts";
export * from "./claude-code.ts";
export * from "./codex-cli.ts";
export * from "./antigravity.ts";
export * from "./pi.ts";

export function parseHarnessName(value: string): HarnessName {
  const lower = value.toLowerCase();
  if (lower === "claude" || lower === "claude-code" || lower === "cc") return "claude-code";
  if (lower === "codex" || lower === "codex-cli" || lower === "openai") return "codex-cli";
  if (lower === "agy" || lower === "antigravity" || lower === "antigravity-cli") return "antigravity";
  if (lower === "pi" || lower === "pi-coding-agent") return "pi";
  throw new Error(`Unsupported harness: ${value}. Expected claude-code, codex-cli, antigravity, or pi.`);
}

export function parseHookInput(
  harness: HarnessName,
  rawPayload: unknown,
  eventHint?: string
): { event: CanonicalEvent | null; rawEventName: string } {
  const obj = (rawPayload && typeof rawPayload === "object" ? rawPayload : {}) as Record<
    string,
    unknown
  >;

  switch (harness) {
    case "claude-code":
      return parseClaudeHook(obj as ClaudeHookStdin, eventHint);
    case "codex-cli":
      return parseCodexHook(obj as CodexHookStdin, eventHint);
    case "antigravity":
      return parseAntigravityHook(obj as AntigravityHookStdin, eventHint);
    case "pi":
      return parsePiHook(obj as PiHookStdin, eventHint);
  }
}

export function formatHookOutput(
  harness: HarnessName,
  rawEventName: string,
  injectedContext?: string,
  userBanner?: string
): Record<string, unknown> {
  switch (harness) {
    case "claude-code":
      return formatClaudeHookOutput(rawEventName, injectedContext, userBanner);
    case "codex-cli":
      return formatCodexHookOutput(rawEventName, injectedContext, userBanner);
    case "antigravity":
      return formatAntigravityHookOutput(rawEventName, injectedContext, userBanner);
    case "pi":
      return formatPiHookOutput(rawEventName, injectedContext, userBanner);
  }
}
