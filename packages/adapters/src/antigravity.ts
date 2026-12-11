import {
  isSelfMemoryTool,
  type CanonicalEvent,
  type CanonicalEventType,
} from "@ai-mem/core";
import {
  detectGitOp,
  extractFilesFromTool,
  normalizeToolName,
} from "./normalize.ts";

export interface AntigravityHookStdin {
  conversationId?: string;
  workspacePaths?: string[];
  transcriptPath?: string;
  artifactDirectoryPath?: string;
  modelName?: string;
  lastUserInput?: string;
  hookEventName?: string;
  cwd?: string;
  // PreInvocation / PostInvocation
  invocationNum?: number;
  initialNumSteps?: number;
  // PostToolUse
  toolCall?: {
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
  };
  stepIdx?: number;
  error?: string;
  // Stop
  executionNum?: number;
  terminationReason?: string;
  fullyIdle?: boolean;
  continuationActive?: boolean;
}

const EVENT_MAP: Record<string, CanonicalEventType> = {
  SessionStart: "session.start",
  PreInvocation: "turn.start",
  PostToolUse: "tool.observed",
  Stop: "turn.stop",
};

export function parseAntigravityHook(
  raw: AntigravityHookStdin,
  eventHint?: string
): { event: CanonicalEvent | null; rawEventName: string } {
  const rawEventName = raw.hookEventName || eventHint || "PostToolUse";
  const eventType = EVENT_MAP[rawEventName];
  if (!eventType) {
    return { event: null, rawEventName };
  }

  // Antigravity PreInvocation fires before EVERY model call in a turn;
  // gate on invocationNum === 0 so we only record/inject once per user turn.
  if (rawEventName === "PreInvocation" && (raw.invocationNum ?? 0) > 0) {
    return { event: null, rawEventName };
  }

  // Avoid duplicate Stop processing during forced continuations
  if (rawEventName === "Stop" && raw.continuationActive) {
    return { event: null, rawEventName };
  }

  const toolName = raw.toolCall?.name;
  if (eventType === "tool.observed" && isSelfMemoryTool(toolName)) {
    return { event: null, rawEventName };
  }

  const cwd = raw.cwd || raw.workspacePaths?.[0] || process.cwd();
  const toolArgs = raw.toolCall?.args;
  const baseTool = normalizeToolName(toolName);
  const canonicalTool = detectGitOp(baseTool, toolArgs);
  const files =
    eventType === "tool.observed"
      ? extractFilesFromTool(toolName, canonicalTool, toolArgs, cwd)
      : undefined;

  return {
    rawEventName,
    event: {
      eventType,
      harness: "antigravity",
      externalSessionId: raw.conversationId || "agy-default",
      cwd,
      modelName: raw.modelName,
      timestamp: new Date().toISOString(),
      prompt: rawEventName === "PreInvocation" ? raw.lastUserInput : undefined,
      rawToolName: toolName,
      canonicalTool: eventType === "tool.observed" ? canonicalTool : undefined,
      toolCallId: raw.toolCall?.id,
      toolArgs,
      // Note: Antigravity PostToolUse omits tool output in stdin;
      // ai-memd's async transcript tailer enriches this from transcriptPath!
      toolError: raw.error || undefined,
      files,
      transcriptPath: raw.transcriptPath,
      stepIdx: raw.stepIdx,
      terminationReason: raw.terminationReason,
      metadata: raw.artifactDirectoryPath
        ? { artifactDirectoryPath: raw.artifactDirectoryPath }
        : undefined,
    },
  };
}

/**
 * Antigravity strictly parses stdout as camelCase protojson.
 * Any unrecognized top-level key (like `additionalContext`) fails deserialization!
 */
export function formatAntigravityHookOutput(
  rawEventName: string,
  injectedSystemMessage?: string,
  userBanner?: string
): Record<string, unknown> {
  const isContextEvent = rawEventName === "SessionStart" || rawEventName === "PreInvocation";
  const hasContext = Boolean(injectedSystemMessage && injectedSystemMessage.trim().length > 0);
  const hasBanner = Boolean(isContextEvent && userBanner && userBanner.trim().length > 0);

  if ((hasContext || hasBanner) && isContextEvent) {
    const step: { systemMessage: string; metadata?: Record<string, string> } = {
      // Antigravity drops injected systemMessage steps when systemMessage is empty ""
      systemMessage: hasContext
        ? injectedSystemMessage!
        : '<ai-mem-context status="active" observations="0" />',
    };
    if (hasBanner) {
      step.metadata = { user_markdown: userBanner! };
    }
    return {
      injectSteps: [{ systemMessage: step }],
    };
  }

  if (rawEventName === "Stop") {
    return { decision: "allow" };
  }

  return {};
}
