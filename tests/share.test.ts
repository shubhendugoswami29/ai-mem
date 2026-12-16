import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  exportProjectMemory,
  getDefaultConfig,
  importExportFile,
  inspectExportBuffer,
  inspectExportFile,
  isValidSqliteBytes,
  listExportHistory,
  MemoryStore,
} from "@ai-mem/core";
import { createDaemonFetchHandler, MemoryEngine } from "@ai-mem/daemon";
import { renderViewerHtml } from "@ai-mem/viewer";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("share-mem: portable SQLite export, inspect, and confirmed import", () => {
  test("exports versioned SQLite snapshots with watermarks and supports --since-last incremental export", () => {
    const dir = makeTempDir("ai-mem-share-core-");
    const store = new MemoryStore(join(dir, "memory.db"));

    const projA = {
      id: "proj_alpha",
      name: "acme/alpha",
      rootPath: "/repo/alpha",
      gitRemote: "github.com/acme/alpha",
    };
    store.upsertProject(projA);

    const obs1 = store.createObservation({
      projectId: projA.id,
      harness: "claude-code",
      gitBranch: "main",
      type: "decision",
      title: "Adopt RS256 with JWKS caching",
      narrative: "Moved off HS256 to RS256 with 5m JWKS cache.",
      facts: ["JWKS TTL = 5m"],
      files: [{ filePath: "src/auth.ts", action: "modified" }],
      createdAt: "2026-12-10T10:00:00.000Z",
    });
    store.upsertHandoff({
      projectId: projA.id,
      gitBranch: "main",
      lastHarness: "claude-code",
      goal: "Finish RS256 rollout",
      completed: ["Updated src/auth.ts"],
      blockers: [],
      decisions: ["Keep legacy fallback"],
      touchedFiles: ["src/auth.ts"],
    });

    // Export v1
    const v1Path = join(dir, "alpha-v1.aimem.db");
    const exp1 = exportProjectMemory(store, { projectId: projA.id, outputPath: v1Path });
    expect(exp1.meta.exportSequence).toBe(1);
    expect(exp1.meta.schemaVersion).toBe(1);
    expect(exp1.meta.observationCount).toBe(1);
    expect(exp1.meta.handoffCount).toBe(1);
    expect(exp1.meta.fromObservationId).toBe(obs1.id);
    expect(exp1.meta.untilObservationId).toBe(obs1.id);
    expect(exp1.meta.untilTimestamp).toBeTruthy();
    expect(isValidSqliteBytes(new Uint8Array(readFileSync(v1Path)))).toBe(true);

    // Add a second observation and export v2 incrementally (--since-last)
    const obs2 = store.createObservation({
      projectId: projA.id,
      harness: "pi",
      gitBranch: "main",
      type: "bugfix",
      title: "Fix expired key refresh race",
      narrative: "Added single-flight mutex around JWKS refresh.",
      files: [{ filePath: "src/jwks.ts", action: "modified" }],
      createdAt: "2026-12-11T12:00:00.000Z",
    });

    const v2Path = join(dir, "alpha-v2.aimem.db");
    const exp2 = exportProjectMemory(store, {
      projectId: projA.id,
      outputPath: v2Path,
      sinceLast: true,
    });
    expect(exp2.meta.exportSequence).toBe(2);
    expect(exp2.meta.observationCount).toBe(1);
    expect(exp2.meta.fromObservationId).toBe(obs2.id);
    expect(exp2.meta.untilObservationId).toBe(obs2.id);

    const history = listExportHistory(store, projA.id);
    expect(history.length).toBe(2);
    expect(history[0]?.exportSequence).toBe(2);

    // Inspect v1 without mutating anything
    const preview = inspectExportFile(v1Path);
    expect(preview.meta.sourceProjectName).toBe("acme/alpha");
    expect(preview.observations[0]?.title).toBe("Adopt RS256 with JWKS caching");
    expect(preview.handoffs[0]?.goal).toBe("Finish RS256 rollout");

    // Import v1 into a DIFFERENT teammate repository & verify idempotency
    const teammateStore = new MemoryStore(join(dir, "teammate.db"));
    const targetProj = {
      id: "proj_teammate",
      name: "teammate/alpha-fork",
      rootPath: "/Users/teammate/alpha-fork",
      gitRemote: "github.com/teammate/alpha-fork",
    };
    const imp1 = importExportFile(teammateStore, v1Path, { targetProject: targetProj });
    expect(imp1.importedObservations).toBe(1);
    expect(imp1.skippedDuplicates).toBe(0);
    expect(imp1.importedHandoffs).toBe(1);

    // Re-importing same file skips duplicates
    const impDup = importExportFile(teammateStore, v1Path, { targetProjectId: targetProj.id });
    expect(impDup.importedObservations).toBe(0);
    expect(impDup.skippedDuplicates).toBe(1);

    // Imported memory is immediately searchable via hybrid FTS5 + vector search
    const hits = teammateStore.searchObservations({ projectId: targetProj.id, query: "RS256 JWKS" });
    expect(hits.length).toBe(1);
    expect(hits[0]?.title).toBe("Adopt RS256 with JWKS caching");

    store.close();
    teammateStore.close();
  });

  test("daemon HTTP endpoints serve /api/export, /api/export/inspect, and enforce confirmation on /api/import", async () => {
    const dir = makeTempDir("ai-mem-share-http-");
    const config = getDefaultConfig(dir);
    const engine = new MemoryEngine(config);
    const fetchHandler = createDaemonFetchHandler(engine);

    engine.store.upsertProject({
      id: "src_proj",
      name: "org/source-repo",
      rootPath: "/repo/src",
      gitRemote: "github.com/org/source-repo",
    });
    engine.store.upsertProject({
      id: "dst_proj",
      name: "org/target-repo",
      rootPath: "/repo/dst",
      gitRemote: "github.com/org/target-repo",
    });
    engine.store.createObservation({
      projectId: "src_proj",
      harness: "antigravity",
      gitBranch: "main",
      type: "convention",
      title: "Use WAL mode for concurrent harness reads",
      narrative: "All harnesses read SQLite concurrently while ai-memd serializes writes.",
    });

    // 1. Export via HTTP
    const expRes = await fetchHandler(new Request("http://localhost/api/export?project=src_proj"));
    expect(expRes.status).toBe(200);
    expect(expRes.headers.get("X-Ai-Mem-Export-Version")).toBe("v1");
    const exportBytes = new Uint8Array(await expRes.arrayBuffer());
    expect(isValidSqliteBytes(exportBytes)).toBe(true);

    // 2. Inspect via HTTP
    const inspRes = await fetchHandler(
      new Request("http://localhost/api/export/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: exportBytes,
      })
    );
    expect(inspRes.status).toBe(200);
    const preview = (await inspRes.json()) as { meta: { exportSequence: number; observationCount: number } };
    expect(preview.meta.exportSequence).toBe(1);
    expect(preview.meta.observationCount).toBe(1);

    // 3. Reject non-SQLite uploads cleanly
    expect(() => inspectExportBuffer(new TextEncoder().encode("not a sqlite file"))).toThrow();

    // 4. Reject unconfirmed import with 400
    const unconfirmedRes = await fetchHandler(
      new Request("http://localhost/api/import?project=dst_proj", {
        method: "POST",
        body: exportBytes,
      })
    );
    expect(unconfirmedRes.status).toBe(400);

    // 5. Confirmed import succeeds
    const confirmedRes = await fetchHandler(
      new Request("http://localhost/api/import?project=dst_proj&confirmed=true", {
        method: "POST",
        body: exportBytes,
      })
    );
    expect(confirmedRes.status).toBe(200);
    const impJson = (await confirmedRes.json()) as { importedObservations: number; targetProjectId: string };
    expect(impJson.importedObservations).toBe(1);
    expect(impJson.targetProjectId).toBe("dst_proj");

    // 6. Viewer inline script has valid JS syntax
    const html = renderViewerHtml();
    const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
    expect(scriptMatch?.[1]).toBeTruthy();
    expect(() => new Function(scriptMatch![1]!)).not.toThrow();

    engine.close();
  });
});
