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

export interface ClaudeHookStdin {
  session_id?: string;
  cwd?: string;
  transcript_path?: string;
  hook_event_name?: string;
  model?: string;
  prompt?: string;
  user_prompt?: string;
  tool_name?: string;
  tool_use_id?: string;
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
  PostToolUseFailure: "tool.observed",
  Stop: "turn.stop",
  SessionEnd: "session.end",
};

export function parseClaudeHook(
  raw: ClaudeHookStdin,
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
      harness: "claude-code",
      externalSessionId: raw.session_id || "claude-default",
      cwd,
      modelName: raw.model,
      timestamp: new Date().toISOString(),
      prompt: raw.prompt ?? raw.user_prompt,
      rawToolName: raw.tool_name,
      canonicalTool: eventType === "tool.observed" ? canonicalTool : undefined,
      toolCallId: raw.tool_use_id,
      toolArgs: raw.tool_input,
      toolResult: stringifyToolResult(raw.tool_response),
      toolError: raw.error ?? (rawEventName === "PostToolUseFailure" ? "tool failed" : undefined),
      files,
      transcriptPath: raw.transcript_path,
      terminationReason: raw.reason,
    },
  };
}

export function formatClaudeHookOutput(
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
