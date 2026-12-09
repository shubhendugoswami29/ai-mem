import { existsSync, openSync, readSync, statSync, closeSync } from "node:fs";
import { redactText, type MemoryStore } from "@ai-mem/core";

export interface TranscriptToolEnrichment {
  toolCallId?: string;
  output?: string;
  assistantSummary?: string;
}

/**
 * Tails a JSONL transcript file incrementally using persisted byte offsets.
 * Primarily used for Antigravity CLI, whose PostToolUse hook omits tool output
 * on stdin but passes `transcriptPath`, `toolCall.id`, and `stepIdx`.
 */
export function readTranscriptDelta(
  store: MemoryStore,
  transcriptPath: string,
  maxBytes = 256_000
): Array<Record<string, unknown>> {
  if (!transcriptPath || !existsSync(transcriptPath)) return [];
  try {
    const stat = statSync(transcriptPath);
    const prevOffset = store.getTranscriptOffset(transcriptPath);
    const startOffset = stat.size < prevOffset ? 0 : prevOffset;
    if (stat.size <= startOffset) return [];

    const bytesToRead = Math.min(stat.size - startOffset, maxBytes);
    const fd = openSync(transcriptPath, "r");
    try {
      const buf = Buffer.alloc(bytesToRead);
      const bytesRead = readSync(fd, buf, 0, bytesToRead, startOffset);
      const chunk = buf.toString("utf8", 0, bytesRead);
      const lastNewline = chunk.lastIndexOf("\n");
      const completePart = lastNewline >= 0 ? chunk.slice(0, lastNewline + 1) : chunk;
      const newOffset = startOffset + Buffer.byteLength(completePart, "utf8");
      store.setTranscriptOffset(transcriptPath, newOffset);

      const records: Array<Record<string, unknown>> = [];
      for (const line of completePart.split("\n")) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed);
          if (parsed && typeof parsed === "object") {
            records.push(parsed as Record<string, unknown>);
          }
        } catch {
          // Ignore partial or non-JSON lines
        }
      }
      return records;
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
}

export function extractTranscriptEnrichments(
  records: Array<Record<string, unknown>>
): Map<string, string> {
  const resultsByCallId = new Map<string, string>();
  for (const rec of records) {
    const callId =
      (typeof rec.toolCallId === "string" && rec.toolCallId) ||
      (typeof rec.tool_use_id === "string" && rec.tool_use_id) ||
      (typeof rec.tool_call_id === "string" && rec.tool_call_id) ||
      (typeof (rec.toolResult as Record<string, unknown> | undefined)?.toolCallId === "string" &&
        ((rec.toolResult as Record<string, unknown>).toolCallId as string));

    if (!callId) continue;

    const rawOutput =
      rec.output ??
      rec.result ??
      rec.tool_response ??
      (rec.toolResult as Record<string, unknown> | undefined)?.output ??
      rec.content;

    if (rawOutput !== undefined && rawOutput !== null) {
      const text = typeof rawOutput === "string" ? rawOutput : JSON.stringify(rawOutput);
      resultsByCallId.set(callId, redactText(text.slice(0, 3000)));
    }
  }
  return resultsByCallId;
}
