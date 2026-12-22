import { existsSync, readdirSync, readFileSync, unlinkSync } from "node:fs";
import { join } from "node:path";
import {
  MemoryStore,
  resolveProjectInfo,
  type AiMemConfig,
  type CanonicalEvent,
  type ContextBundle,
  type ObservationRecord,
} from "@ai-mem/core";
import { synthesizeEvents } from "./observer.ts";
import { extractTranscriptEnrichments, readTranscriptDelta } from "./transcript-tailer.ts";

export interface StreamNotification {
  kind: "observation" | "handoff" | "session" | "event" | "refresh";
  timestamp: string;
  projectId: string;
  harness?: string;
  id?: number | string;
}

type StreamListener = (note: StreamNotification) => void;

export class MemoryEngine {
  public readonly store: MemoryStore;
  public readonly config: AiMemConfig;
  private readonly listeners = new Set<StreamListener>();
  private readonly flushingSessions = new Set<string>();

  constructor(config: AiMemConfig, store?: MemoryStore) {
    this.config = config;
    this.store = store ?? new MemoryStore(config.dbPath);
  }

  close(): void {
    this.store.close();
  }

  subscribe(listener: StreamListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Tells open viewers to reload after a bulk change that isn't tied to one project. */
  notifyRefresh(): void {
    this.emit({ kind: "refresh", timestamp: new Date().toISOString(), projectId: "" });
  }

  private emit(note: StreamNotification): void {
    for (const listener of this.listeners) {
      try {
        listener(note);
      } catch {
        // Ignore dead listeners
      }
    }
  }

  getContext(cwd: string): ContextBundle {
    const project = resolveProjectInfo(cwd, this.config.handoff.includeGitStatus);
    this.store.upsertProject(project);
    return this.store.buildContextBundle(
      project,
      this.config.handoff.recentObservationsLimit,
      `http://${this.config.httpHost}:${this.config.httpPort}`
    );
  }

  async ingestEvent(
    event: CanonicalEvent,
    options: { flushSync?: boolean } = {}
  ): Promise<{ sessionId: string; projectId: string; context?: ContextBundle }> {
    // Keep hot-path hooks fast (<30ms): avoid full working-tree `git status` scan here
    const project = resolveProjectInfo(event.cwd, false);
    this.store.upsertProject(project);

    const session = this.store.upsertSession({
      projectId: project.id,
      harness: event.harness,
      externalSessionId: event.externalSessionId,
      gitBranch: project.gitBranch,
      modelName: event.modelName,
    });

    const viewerUrl = `http://${this.config.httpHost}:${this.config.httpPort}`;

    if (event.eventType === "session.start") {
      const context = this.store.buildContextBundle(
        project,
        this.config.handoff.recentObservationsLimit,
        viewerUrl
      );
      this.store.markSessionContextInjected(session.id);
      this.emit({
        kind: "session",
        timestamp: new Date().toISOString(),
        projectId: project.id,
        harness: event.harness,
        id: session.id,
      });
      return { sessionId: session.id, projectId: project.id, context };
    }

    // Enqueue raw event for asynchronous observation compression
    this.store.enqueueRawEvent({
      sessionId: session.id,
      projectId: project.id,
      harness: event.harness,
      gitBranch: project.gitBranch,
      event,
    });

    this.emit({
      kind: "event",
      timestamp: new Date().toISOString(),
      projectId: project.id,
      harness: event.harness,
    });

    // If a harness (e.g. Codex CLI) fires UserPromptSubmit (turn.start) without
    // having fired SessionStart first, inject the context + banner once on Turn 1!
    let context: ContextBundle | undefined;
    if (event.eventType === "turn.start" && !this.store.hasSessionContextInjected(session.id)) {
      context = this.store.buildContextBundle(
        project,
        this.config.handoff.recentObservationsLimit,
        viewerUrl
      );
      this.store.markSessionContextInjected(session.id);
    }

    const shouldFlush = event.eventType === "turn.stop" || event.eventType === "session.end";
    if (shouldFlush) {
      if (options.flushSync) {
        await this.flushSession(session.id, event.eventType === "session.end");
      } else {
        void this.flushSession(session.id, event.eventType === "session.end");
      }
    }

    return { sessionId: session.id, projectId: project.id, context };
  }

  async flushSession(sessionId: string, endSession = false): Promise<ObservationRecord[]> {
    if (this.flushingSessions.has(sessionId)) return [];
    this.flushingSessions.add(sessionId);

    try {
      const pending = this.store.getPendingRawEvents(100, sessionId);
      if (pending.length === 0) {
        if (endSession) this.store.endSession(sessionId);
        return [];
      }

      // Enrich Antigravity (or other) tool events with outputs from JSONL transcripts
      const transcriptPaths = new Set<string>();
      for (const ev of pending) {
        if (ev.payload.transcriptPath && !ev.payload.toolResult) {
          transcriptPaths.add(ev.payload.transcriptPath);
        }
      }

      const enrichments = new Map<string, string>();
      for (const tp of transcriptPaths) {
        const delta = readTranscriptDelta(this.store, tp);
        const map = extractTranscriptEnrichments(delta);
        for (const [k, v] of map) enrichments.set(k, v);
      }

      for (const ev of pending) {
        if (!ev.payload.toolResult && ev.payload.toolCallId) {
          const found = enrichments.get(ev.payload.toolCallId);
          if (found) ev.payload.toolResult = found;
        }
      }

      const sample = pending[pending.length - 1]!;
      const existingHandoff = this.store.getHandoff(sample.projectId, sample.gitBranch);

      const synthesis = await synthesizeEvents(
        this.config,
        sample.harness,
        pending,
        existingHandoff
      );

      const created: ObservationRecord[] = [];
      for (const obs of synthesis.observations) {
        const record = this.store.createObservation({
          projectId: sample.projectId,
          sessionId,
          harness: sample.harness,
          gitBranch: sample.gitBranch,
          type: obs.type,
          title: obs.title,
          narrative: obs.narrative,
          facts: obs.facts,
          concepts: obs.concepts,
          files: obs.files,
        });
        created.push(record);
        this.emit({
          kind: "observation",
          timestamp: record.createdAt,
          projectId: record.projectId,
          harness: record.harness,
          id: record.id,
        });
      }

      if (synthesis.handoff) {
        this.store.upsertHandoff({
          projectId: sample.projectId,
          gitBranch: sample.gitBranch,
          lastHarness: sample.harness,
          lastSessionId: sessionId,
          ...synthesis.handoff,
        });
        this.emit({
          kind: "handoff",
          timestamp: new Date().toISOString(),
          projectId: sample.projectId,
          harness: sample.harness,
        });
      }

      this.store.markRawEventsStatus(
        pending.map((p) => p.id),
        "processed"
      );

      if (endSession) {
        const summary = created.map((c) => c.title).join("; ") || synthesis.handoff?.goal;
        this.store.endSession(sessionId, summary);
      }

      return created;
    } finally {
      this.flushingSessions.delete(sessionId);
    }
  }

  /**
   * Drains drop-files written by sandboxed hooks that could not reach IPC directly.
   */
  async drainInbox(): Promise<number> {
    if (!existsSync(this.config.inboxDir)) return 0;
    const files = readdirSync(this.config.inboxDir)
      .filter((f) => f.endsWith(".json"))
      .sort();

    let count = 0;
    for (const file of files) {
      const fullPath = join(this.config.inboxDir, file);
      try {
        const raw = readFileSync(fullPath, "utf8");
        const event = JSON.parse(raw) as CanonicalEvent;
        await this.ingestEvent(event, { flushSync: event.eventType === "turn.stop" || event.eventType === "session.end" });
        unlinkSync(fullPath);
        count++;
      } catch {
        // Remove corrupted drop-file to avoid infinite retry
        try {
          unlinkSync(fullPath);
        } catch {
          // ignore
        }
      }
    }
    return count;
  }
}
