import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  AI_MEM_VERSION,
  buildDefaultExportFilename,
  ensureDataDir,
  exportProjectMemory,
  importExportBuffer,
  inspectExportBuffer,
  listExportHistory,
  readCachedUpdateStatus,
  refreshUpdateCheck,
  resolveProjectInfo,
  writeDefaultConfigIfMissing,
  type AiMemConfig,
  type CanonicalEvent,
  type HarnessName,
  type ObservationType,
} from "@ai-mem/core";
import { renderViewerHtml } from "@ai-mem/viewer";
import { runAutoImport, type AutoImportSources } from "./auto-import.ts";
import { MemoryEngine } from "./engine.ts";

export interface DaemonHandle {
  engine: MemoryEngine;
  httpServer?: ReturnType<typeof Bun.serve>;
  unixServer?: ReturnType<typeof Bun.serve>;
  stop: () => void;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
    },
  });
}

export function createDaemonFetchHandler(
  engine: MemoryEngine,
  mcpPostHandler?: (req: Request) => Promise<Response>
) {
  return async (req: Request): Promise<Response> => {
    const url = new URL(req.url, "http://localhost");
    const path = url.pathname;

    try {
      if (req.method === "OPTIONS") {
        return new Response(null, {
          status: 204,
          headers: {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
          },
        });
      }

      if (path === "/health") {
        return json({
          ok: true,
          pid: process.pid,
          version: AI_MEM_VERSION,
          update: readCachedUpdateStatus(engine.config.homeDir),
          stats: engine.store.getStats(),
        });
      }

      if (path === "/" && req.method === "GET") {
        return new Response(renderViewerHtml(), {
          headers: { "Content-Type": "text/html; charset=utf-8" },
        });
      }

      if (path === "/mcp" && mcpPostHandler) {
        return await mcpPostHandler(req);
      }

      if (path === "/api/events" && req.method === "POST") {
        const body = (await req.json()) as { event: CanonicalEvent; flushSync?: boolean };
        const result = await engine.ingestEvent(body.event, { flushSync: body.flushSync });
        return json(result);
      }

      if (path === "/api/context" && req.method === "GET") {
        const cwd = url.searchParams.get("cwd") || process.cwd();
        return json(engine.getContext(cwd));
      }

      if (path === "/api/search" && req.method === "GET") {
        const cwd = url.searchParams.get("cwd");
        const projectId =
          url.searchParams.get("project") ||
          (cwd ? resolveProjectInfo(cwd, false).id : undefined);

        const rows = engine.store.searchObservations({
          query: url.searchParams.get("q") || undefined,
          projectId,
          gitBranch: url.searchParams.get("branch") || undefined,
          harness: (url.searchParams.get("harness") as HarnessName) || undefined,
          type: (url.searchParams.get("type") as ObservationType) || undefined,
          file: url.searchParams.get("file") || undefined,
          since: url.searchParams.get("since") || undefined,
          limit: url.searchParams.get("limit") ? Number(url.searchParams.get("limit")) : 20,
        });
        return json(rows);
      }

      if (path === "/api/timeline" && req.method === "GET") {
        const anchor = Number(url.searchParams.get("anchor"));
        if (!Number.isFinite(anchor)) return json({ error: "anchor must be numeric" }, 400);
        const before = Number(url.searchParams.get("before") || 4);
        const after = Number(url.searchParams.get("after") || 4);
        const projectId = url.searchParams.get("project") || undefined;
        return json(engine.store.getTimeline(anchor, before, after, projectId));
      }

      if (path === "/api/observations" && req.method === "GET") {
        const idsParam = url.searchParams.get("ids") || "";
        const ids = idsParam
          .split(",")
          .map((x) => Number(x.trim()))
          .filter((x) => Number.isFinite(x) && x > 0);
        return json(engine.store.getObservationsByIds(ids));
      }

      if (path === "/api/observations" && req.method === "POST") {
        const body = (await req.json()) as {
          cwd?: string;
          projectId?: string;
          gitBranch?: string;
          harness?: HarnessName;
          type?: ObservationType;
          title: string;
          narrative: string;
          facts?: string[];
          concepts?: string[];
          files?: Array<{ filePath: string; action: "read" | "modified" | "created" | "deleted" }>;
          updateHandoffDecision?: boolean;
        };

        const project = resolveProjectInfo(body.cwd || process.cwd(), false);
        engine.store.upsertProject(project);
        const projectId = body.projectId || project.id;
        const gitBranch = body.gitBranch || project.gitBranch;
        const harness = body.harness || "antigravity";

        const created = engine.store.createObservation({
          projectId,
          harness,
          gitBranch,
          type: body.type || "note",
          title: body.title,
          narrative: body.narrative,
          facts: body.facts,
          concepts: body.concepts,
          files: body.files,
        });

        if (body.type === "decision" || body.updateHandoffDecision) {
          const existing = engine.store.getHandoff(projectId, gitBranch);
          engine.store.upsertHandoff({
            projectId,
            gitBranch,
            lastHarness: harness,
            goal: existing?.goal || body.title,
            completed: existing?.completed ?? [],
            blockers: existing?.blockers ?? [],
            decisions: [...(existing?.decisions ?? []), body.title],
            touchedFiles: [
              ...(existing?.touchedFiles ?? []),
              ...(body.files?.map((f) => f.filePath) ?? []),
            ],
          });
        }

        return json(created, 201);
      }

      if (path.startsWith("/api/observations/") && req.method === "DELETE") {
        const id = Number(path.slice("/api/observations/".length));
        if (!Number.isFinite(id) || id <= 0) return json({ error: "Invalid observation ID" }, 400);
        const deleted = engine.store.deleteObservation(id);
        return json({ deleted, id }, deleted ? 200 : 404);
      }

      if (path === "/api/handoff" && req.method === "GET") {
        const cwd = url.searchParams.get("cwd") || process.cwd();
        const project = resolveProjectInfo(cwd, false);
        const projectId = url.searchParams.get("project") || project.id;
        const branch = url.searchParams.get("branch") || project.gitBranch;
        return json(engine.store.getHandoff(projectId, branch) ?? engine.store.getHandoff(projectId));
      }

      if (path === "/api/handoffs" && req.method === "GET") {
        const projectId = url.searchParams.get("project") || undefined;
        return json(engine.store.listHandoffs(projectId));
      }

      if (path === "/api/projects" && req.method === "GET") {
        return json(engine.store.listProjectSummaries());
      }

      if (path === "/api/exports" && req.method === "GET") {
        const projectId = url.searchParams.get("project") || undefined;
        return json(listExportHistory(engine.store, projectId));
      }

      if (path === "/api/export" && req.method === "GET") {
        const projectId = url.searchParams.get("project");
        if (!projectId) {
          return json({ error: "Missing required query parameter: project" }, 400);
        }
        const gitBranch = url.searchParams.get("branch") || undefined;
        const sinceLast =
          url.searchParams.get("sinceLast") === "1" || url.searchParams.get("sinceLast") === "true";
        const tempPath = join(tmpdir(), `ai-mem-dl-${process.pid}-${randomUUID().slice(0, 8)}.aimem.db`);
        try {
          const exported = exportProjectMemory(engine.store, {
            projectId,
            outputPath: tempPath,
            gitBranch,
            sinceLast,
          });
          const bytes = readFileSync(tempPath);
          const filename = buildDefaultExportFilename(
            exported.meta.sourceProjectName,
            exported.meta.exportSequence,
            new Date(exported.meta.exportedAt)
          );
          return new Response(bytes, {
            status: 200,
            headers: {
              "Content-Type": "application/x-sqlite3",
              "Content-Disposition": `attachment; filename="${filename}"`,
              "X-Ai-Mem-Export-Version": `v${exported.meta.exportSequence}`,
              "X-Ai-Mem-Export-Filename": filename,
              "Access-Control-Allow-Origin": "*",
              "Access-Control-Expose-Headers": "Content-Disposition, X-Ai-Mem-Export-Version, X-Ai-Mem-Export-Filename",
            },
          });
        } finally {
          try {
            rmSync(tempPath, { force: true });
          } catch {
            // ignore
          }
        }
      }

      if (path === "/api/export/inspect" && req.method === "POST") {
        const contentType = req.headers.get("content-type") || "";
        let bytes: Uint8Array;
        if (contentType.includes("multipart/form-data")) {
          const form = await req.formData();
          const file = form.get("file");
          if (!(file instanceof File)) {
            return json({ error: "Missing multipart file field 'file'" }, 400);
          }
          bytes = new Uint8Array(await file.arrayBuffer());
        } else {
          bytes = new Uint8Array(await req.arrayBuffer());
        }
        const preview = inspectExportBuffer(bytes);
        return json(preview);
      }

      if (path === "/api/import" && req.method === "POST") {
        const confirmed =
          url.searchParams.get("confirmed") === "true" ||
          url.searchParams.get("confirmed") === "1" ||
          req.headers.get("x-ai-mem-confirm") === "true";
        if (!confirmed) {
          return json(
            { error: "Import requires explicit user confirmation (confirmed=true)." },
            400
          );
        }

        const targetProjectId = url.searchParams.get("project") || undefined;
        if (!targetProjectId) {
          return json({ error: "Missing required query parameter: project" }, 400);
        }

        const contentType = req.headers.get("content-type") || "";
        let bytes: Uint8Array;
        if (contentType.includes("multipart/form-data")) {
          const form = await req.formData();
          const file = form.get("file");
          if (!(file instanceof File)) {
            return json({ error: "Missing multipart file field 'file'" }, 400);
          }
          bytes = new Uint8Array(await file.arrayBuffer());
        } else {
          bytes = new Uint8Array(await req.arrayBuffer());
        }

        const result = importExportBuffer(engine.store, bytes, { targetProjectId });
        return json(result, 200);
      }

      if (path === "/api/stats" && req.method === "GET") {
        return json({
          ...engine.store.getStats(),
          version: AI_MEM_VERSION,
          update: readCachedUpdateStatus(engine.config.homeDir),
        });
      }

      if (path === "/api/stream" && req.method === "GET") {
        let unsubscribe: (() => void) | undefined;
        let heartbeat: ReturnType<typeof setInterval> | undefined;

        const stream = new ReadableStream({
          start(controller) {
            const encoder = new TextEncoder();
            controller.enqueue(encoder.encode(": connected\n\n"));
            unsubscribe = engine.subscribe((note) => {
              controller.enqueue(encoder.encode(`data: ${JSON.stringify(note)}\n\n`));
            });
            heartbeat = setInterval(() => {
              try {
                controller.enqueue(encoder.encode(": ping\n\n"));
              } catch {
                // stream closed
              }
            }, 15_000);
          },
          cancel() {
            unsubscribe?.();
            if (heartbeat) clearInterval(heartbeat);
          },
        });

        return new Response(stream, {
          headers: {
            "Content-Type": "text/event-stream",
            "Cache-Control": "no-cache",
            Connection: "keep-alive",
            "Access-Control-Allow-Origin": "*",
          },
        });
      }

      return json({ error: "Not found" }, 404);
    } catch (err) {
      return json(
        { error: err instanceof Error ? err.message : String(err) },
        500
      );
    }
  };
}

export function startDaemon(
  config: AiMemConfig,
  options: { enableHttp?: boolean; enableUnix?: boolean; mcpPostHandler?: (req: Request) => Promise<Response> } = {}
): DaemonHandle {
  ensureDataDir(config);
  writeDefaultConfigIfMissing(config);

  const engine = new MemoryEngine(config);
  const fetchHandler = createDaemonFetchHandler(engine, options.mcpPostHandler);

  let unixServer: ReturnType<typeof Bun.serve> | undefined;
  let httpServer: ReturnType<typeof Bun.serve> | undefined;

  if (options.enableUnix !== false) {
    if (existsSync(config.socketPath)) {
      try {
        unlinkSync(config.socketPath);
      } catch {
        // ignore stale socket removal error
      }
    }
    unixServer = Bun.serve({
      unix: config.socketPath,
      idleTimeout: 0,
      fetch: fetchHandler,
    });
  }

  if (options.enableHttp !== false) {
    httpServer = Bun.serve({
      hostname: config.httpHost,
      port: config.httpPort,
      idleTimeout: 0,
      fetch: fetchHandler,
    });
  }

  writeFileSync(config.pidPath, String(process.pid), "utf8");

  // data_version changes when another process (CLI import, save, delete) commits to the DB
  const readDataVersion = () =>
    (engine.store.db.query("PRAGMA data_version").get() as { data_version: number }).data_version;
  let dataVersion = readDataVersion();

  // Periodic inbox drain + raw event pruning
  void engine.drainInbox();
  const inboxTimer = setInterval(() => {
    void engine.drainInbox();
    const current = readDataVersion();
    if (current !== dataVersion) {
      dataVersion = current;
      engine.notifyRefresh();
    }
  }, 2500);

  // Import existing memory in the background, then keep picking up new and edited files
  const importAbort = new AbortController();
  let importing = false;
  const autoImport = async (sources?: AutoImportSources) => {
    if (importing) return;
    importing = true;
    try {
      await runAutoImport(engine, importAbort.signal, sources);
    } finally {
      importing = false;
    }
  };
  void autoImport();
  // claude-mem is a one-time migration that reads its whole database, so it isn't repeated
  const importTimer = setInterval(() => void autoImport({ skipClaudeMem: true }), 5 * 60_000);

  const pruneTimer = setInterval(() => {
    engine.store.pruneOldRawEvents(config.observer.maxRawRetentionDays);
  }, 3_600_000);

  // Non-blocking background update check (respects 24h cache & AI_MEM_NO_UPDATE_CHECK=1)
  void refreshUpdateCheck({ homeDir: config.homeDir });
  const updateTimer = setInterval(() => {
    void refreshUpdateCheck({ homeDir: config.homeDir });
  }, 12 * 3_600_000);

  const stop = () => {
    importAbort.abort();
    clearInterval(importTimer);
    clearInterval(inboxTimer);
    clearInterval(pruneTimer);
    clearInterval(updateTimer);
    unixServer?.stop(true);
    httpServer?.stop(true);
    engine.close();
    if (existsSync(config.socketPath)) {
      try {
        unlinkSync(config.socketPath);
      } catch {
        // ignore
      }
    }
    if (existsSync(config.pidPath)) {
      try {
        unlinkSync(config.pidPath);
      } catch {
        // ignore
      }
    }
  };

  return { engine, httpServer, unixServer, stop };
}
