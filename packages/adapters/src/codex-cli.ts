import {
  isSelfMemoryTool,
  type CanonicalEvent,
  type CanonicalEventType,
} from "@ai-mem/core";
import {
  detectGitOp,
  extractFilesFromTool,
  normalizeToolName,
  stringifyToolResult,
} from "./normalize.ts";

export interface CodexHookStdin {
  session_id?: string;
  thread_id?: string;
  cwd?: string;
  transcript_path?: string;
  hook_event_name?: string;
  model?: string;
  prompt?: string;
  input?: string;
  tool_name?: string;
  tool_call_id?: string;
  tool_input?: Record<string, unknown>;
  tool_response?: unknown;
  error?: string;
  stop_hook_active?: boolean;
  reason?: string;
}

const EVENT_MAP: Record<string, CanonicalEventType> = {
  SessionStart: "session.start",
  UserPromptSubmit: "turn.start",
  PostToolUse: "tool.observed",
  Stop: "turn.stop",
  SessionEnd: "session.end",
};

export function parseCodexHook(
  raw: CodexHookStdin,
  eventHint?: string
): { event: CanonicalEvent | null; rawEventName: string } {
  const rawEventName = raw.hook_event_name || eventHint || "PostToolUse";
  const eventType = EVENT_MAP[rawEventName];
  if (!eventType) {
    return { event: null, rawEventName };
  }

  if (eventType === "turn.stop" && raw.stop_hook_active) {
    return { event: null, rawEventName };
  }

  if (eventType === "tool.observed" && isSelfMemoryTool(raw.tool_name)) {
    return { event: null, rawEventName };
  }

  const cwd = raw.cwd || process.cwd();
  const baseTool = normalizeToolName(raw.tool_name);
  const canonicalTool = detectGitOp(baseTool, raw.tool_input);
  const files =
    eventType === "tool.observed"
      ? extractFilesFromTool(raw.tool_name, canonicalTool, raw.tool_input, cwd)
      : undefined;

  return {
    rawEventName,
    event: {
      eventType,
      harness: "codex-cli",
      externalSessionId: raw.session_id || raw.thread_id || "codex-default",
      cwd,
      modelName: raw.model,
      timestamp: new Date().toISOString(),
      prompt: raw.prompt ?? raw.input,
      rawToolName: raw.tool_name,
      canonicalTool: eventType === "tool.observed" ? canonicalTool : undefined,
      toolCallId: raw.tool_call_id,
      toolArgs: raw.tool_input,
      toolResult: stringifyToolResult(raw.tool_response),
      toolError: raw.error,
      files,
      transcriptPath: raw.transcript_path,
      terminationReason: raw.reason,
    },
  };
}

export function formatCodexHookOutput(
  rawEventName: string,
  additionalContext?: string,
  userBanner?: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const isContextEvent = rawEventName === "SessionStart" || rawEventName === "UserPromptSubmit";
  if (isContextEvent && userBanner && userBanner.trim().length > 0) {
    out.systemMessage = userBanner;
  }
  if (isContextEvent && additionalContext && additionalContext.trim().length > 0) {
    out.hookSpecificOutput = {
      hookEventName: rawEventName,
      additionalContext,
    };
  }
  return out;
}
