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

export interface PiHookStdin {
  session_id?: string;
  sessionId?: string;
  cwd?: string;
  session_file?: string;
  transcript_path?: string;
  event?: string;
  hook_event_name?: string;
  reason?: string;
  model?: string;
  prompt?: string;
  tool_name?: string;
  toolName?: string;
  tool_call_id?: string;
  toolCallId?: string;
  tool_input?: Record<string, unknown>;
  input?: Record<string, unknown>;
  tool_result?: unknown;
  content?: unknown;
  is_error?: boolean;
  isError?: boolean;
  error?: string;
}

const EVENT_MAP: Record<string, CanonicalEventType> = {
  session_start: "session.start",
  SessionStart: "session.start",
  before_agent_start: "turn.start",
  input: "turn.start",
  UserPromptSubmit: "turn.start",
  tool_result: "tool.observed",
  tool_execution_end: "tool.observed",
  PostToolUse: "tool.observed",
  agent_end: "turn.stop",
  Stop: "turn.stop",
  session_shutdown: "session.end",
  SessionEnd: "session.end",
};

function extractPiContentText(raw: PiHookStdin): unknown {
  if (raw.tool_result !== undefined) return raw.tool_result;
  if (Array.isArray(raw.content)) {
    const texts: string[] = [];
    for (const part of raw.content) {
      if (part && typeof part === "object" && (part as Record<string, unknown>).type === "text") {
        const text = (part as Record<string, unknown>).text;
        if (typeof text === "string") texts.push(text);
      }
    }
    if (texts.length > 0) return texts.join("\n");
  }
  return raw.content;
}

export function parsePiHook(
  raw: PiHookStdin,
  eventHint?: string
): { event: CanonicalEvent | null; rawEventName: string } {
  const rawEventName = raw.event || raw.hook_event_name || eventHint || "tool_result";
  const eventType = EVENT_MAP[rawEventName];
  if (!eventType) {
    return { event: null, rawEventName };
  }

  const toolName = raw.tool_name ?? raw.toolName;
  if (eventType === "tool.observed" && isSelfMemoryTool(toolName)) {
    return { event: null, rawEventName };
  }

  const cwd = raw.cwd || process.cwd();
  const toolInput = raw.tool_input ?? raw.input;
  const baseTool = normalizeToolName(toolName);
  const canonicalTool = detectGitOp(baseTool, toolInput);
  const files =
    eventType === "tool.observed"
      ? extractFilesFromTool(toolName, canonicalTool, toolInput, cwd)
      : undefined;

  const isError = Boolean(raw.is_error ?? raw.isError);
  const toolResultText = stringifyToolResult(extractPiContentText(raw));

  return {
    rawEventName,
    event: {
      eventType,
      harness: "pi",
      externalSessionId: raw.session_id || raw.sessionId || "pi-default",
      cwd,
      modelName: raw.model,
      timestamp: new Date().toISOString(),
      prompt: raw.prompt,
      rawToolName: toolName,
      canonicalTool: eventType === "tool.observed" ? canonicalTool : undefined,
      toolCallId: raw.tool_call_id ?? raw.toolCallId,
      toolArgs: toolInput,
      toolResult: toolResultText,
      toolError: raw.error ?? (isError ? toolResultText || "tool failed" : undefined),
      files,
      transcriptPath: raw.session_file ?? raw.transcript_path,
      terminationReason: raw.reason,
    },
  };
}

export function formatPiHookOutput(
  rawEventName: string,
  additionalContext?: string,
  userBanner?: string
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const isContextEvent =
    rawEventName === "session_start" ||
    rawEventName === "SessionStart" ||
    rawEventName === "before_agent_start" ||
    rawEventName === "UserPromptSubmit";

  if (isContextEvent && additionalContext && additionalContext.trim().length > 0) {
    out.additionalContext = additionalContext;
  }
  if (isContextEvent && userBanner && userBanner.trim().length > 0) {
    out.userBanner = userBanner;
  }
  return out;
}
