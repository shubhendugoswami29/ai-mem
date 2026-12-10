import { randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  ensureDataDir,
  MemoryStore,
  resolveProjectInfo,
  type AiMemConfig,
  type CanonicalEvent,
  type ContextBundle,
} from "@ai-mem/core";
import { MemoryEngine } from "./engine.ts";

async function fetchDaemon(
  config: AiMemConfig,
  path: string,
  init: RequestInit = {},
  timeoutMs = 250
): Promise<Response | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    if (existsSync(config.socketPath)) {
      const res = await fetch(`http://localhost${path}`, {
        ...init,
        signal: controller.signal,
        // Bun-native Unix domain socket fetch
        unix: config.socketPath,
      } as RequestInit);
      return res;
    }
    const res = await fetch(`http://${config.httpHost}:${config.httpPort}${path}`, {
      ...init,
      signal: controller.signal,
    });
    return res;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function isDaemonHealthy(config: AiMemConfig): Promise<boolean> {
  const res = await fetchDaemon(config, "/health", { method: "GET" }, 250);
  return Boolean(res && res.ok);
}

let spoolSeq = 0;

/**
 * Spool a canonical event to the file-based inbox if IPC is blocked (e.g., sandboxed hook).
 */
export function spoolEventToInbox(config: AiMemConfig, event: CanonicalEvent): string {
  ensureDataDir(config);
  const seq = String(++spoolSeq).padStart(6, "0");
  const filename = `${Date.now()}-${seq}-${randomUUID().slice(0, 6)}.json`;
  const target = join(config.inboxDir, filename);
  writeFileSync(target, JSON.stringify(event), "utf8");
  return target;
}

/**
 * Sends an event to ai-memd if reachable; otherwise gracefully falls back to:
 *  - Direct local SQLite ingest + flush (for session.start / turn.stop / session.end so context works even without daemon!)
 *  - Or inbox drop-file if SQLite write is busy/restricted.
 */
export async function dispatchHookEvent(
  config: AiMemConfig,
  event: CanonicalEvent
): Promise<{ context?: ContextBundle; via: "daemon" | "direct" | "inbox" }> {
  const res = await fetchDaemon(
    config,
    "/api/events",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ event }),
    },
    event.eventType === "session.start" || event.eventType === "turn.start" ? 2500 : 500
  );

  if (res && res.ok) {
    const data = (await res.json()) as { context?: ContextBundle };
    return { context: data.context, via: "daemon" };
  }

  // Fallback: direct local WAL SQLite write (fast, zero network required!)
  try {
    ensureDataDir(config);
    const engine = new MemoryEngine(config);
    try {
      const result = await engine.ingestEvent(event, {
        flushSync: event.eventType === "turn.stop" || event.eventType === "session.end",
      });
      return { context: result.context, via: "direct" };
    } finally {
      engine.close();
    }
  } catch {
    // Last-resort fallback: atomic inbox drop-file + best-effort read-only context
    spoolEventToInbox(config, event);
    if (event.eventType === "session.start") {
      try {
        const store = new MemoryStore(config.dbPath);
        try {
          const project = resolveProjectInfo(event.cwd, config.handoff.includeGitStatus);
          return {
            context: store.buildContextBundle(project, config.handoff.recentObservationsLimit),
            via: "inbox",
          };
        } finally {
          store.close();
        }
      } catch {
        return { via: "inbox" };
      }
    }
    return { via: "inbox" };
  }
}
