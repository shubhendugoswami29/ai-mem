import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  computeLocalEmbedding,
  cosineSimilarity,
  getDefaultConfig,
  MemoryStore,
} from "@ai-mem/core";
import { createDaemonFetchHandler, MemoryEngine } from "@ai-mem/daemon";
import { importClaudeMemDatabase } from "../packages/cli/src/importer.ts";
import {
  checkInstalledPlugins,
  wireClaudeGlobalConfig,
  wireCodexGlobalConfig,
  wirePiGlobalConfig,
} from "../packages/cli/src/install.ts";
import { renderLaunchdPlist } from "../packages/cli/src/service.ts";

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

describe("phase 3: hybrid vector RRF search, staleness & deletion", () => {
  test("local semantic vector finds morphological matches missed by exact FTS5", () => {
    const a = computeLocalEmbedding("authentication token refresh");
    const b = computeLocalEmbedding("auth tokens refreshing");
    const c = computeLocalEmbedding("css grid layout footer");
    expect(cosineSimilarity(a, b)).toBeGreaterThan(cosineSimilarity(a, c));

    const store = new MemoryStore(":memory:");
    store.upsertProject({ id: "p1", name: "demo", rootPath: "/demo", gitRemote: null });
    store.createObservation({
      projectId: "p1",
      harness: "antigravity",
      gitBranch: "main",
      type: "bugfix",
      title: "Fixed auth tokenizing lock in middleware",
      narrative: "Serialized token refresh calls to prevent race conditions.",
    });

    // Query with morphological variant "authentication" still matches via hybrid RRF vector search!
    const hits = store.searchObservations({ projectId: "p1", query: "authentication refreshing" });
    expect(hits.length).toBe(1);
    expect(hits[0]?.title).toContain("tokenizing");
    store.close();
  });

  test("annotates stale observations when referenced files changed afterward", () => {
    const repoDir = makeTempDir("ai-mem-stale-");
    const targetFile = join(repoDir, "src.ts");
    writeFileSync(targetFile, "export const v = 1;\n", "utf8");

    const store = new MemoryStore(":memory:");
    store.upsertProject({ id: "p_stale", name: "stale", rootPath: repoDir, gitRemote: null });
    const obs = store.createObservation({
      projectId: "p_stale",
      harness: "claude-code",
      gitBranch: "main",
      type: "note",
      title: "Documented v1 export in src.ts",
      narrative: "src.ts exports v=1",
      files: [{ filePath: "src.ts", action: "read" }],
    });

    // Advance file mtime 60s into the future relative to observation createdAt
    const future = new Date(Date.parse(obs.createdAt) + 60_000);
    utimesSync(targetFile, future, future);

    const rows = store.searchObservations({ projectId: "p_stale" });
    const annotated = store.annotateStaleness(rows, repoDir);
    expect(annotated[0]?.stale).toBe(true);
    expect(annotated[0]?.staleFiles).toEqual(["src.ts"]);
    store.close();
  });

  test("deletes observations cleanly from SQLite, FTS5, and daemon API", async () => {
    const homeDir = makeTempDir("ai-mem-del-");
    const config = getDefaultConfig(homeDir);
    const engine = new MemoryEngine(config);
    const handler = createDaemonFetchHandler(engine);

    engine.store.upsertProject({ id: "p_del", name: "del", rootPath: "/del", gitRemote: null });
    const obs = engine.store.createObservation({
      projectId: "p_del",
      harness: "codex-cli",
      gitBranch: "main",
      type: "note",
      title: "Temporary ephemeral debugging observation",
      narrative: "Remove after testing deletion.",
    });

    const delRes = await handler(
      new Request(`http://localhost/api/observations/${obs.id}`, { method: "DELETE" })
    );
    expect(delRes.status).toBe(200);
    const remaining = engine.store.searchObservations({ projectId: "p_del", query: "ephemeral" });
    expect(remaining.length).toBe(0);
    engine.close();
  });
});

describe("phase 4: claude-mem importer & launchd plist", () => {
  test("imports historical claude-mem.db idempotently", () => {
    const dir = makeTempDir("ai-mem-import-");
    const legacyPath = join(dir, "claude-mem.db");
    const legacy = new Database(legacyPath, { create: true });
    legacy.run(`
      CREATE TABLE observations (
        id INTEGER PRIMARY KEY,
        project TEXT,
        project_path TEXT,
        type TEXT,
        title TEXT,
        narrative TEXT,
        facts TEXT,
        concepts TEXT,
        files_modified TEXT
      );
    `);
    legacy
      .query(
        `INSERT INTO observations (id, project, project_path, type, title, narrative, facts, concepts, files_modified)
         VALUES (1, 'acme/web', '/work/web', 'decision', 'Adopt Tailwind v4', 'Migrated CSS tokens to Tailwind v4.', '["Zero runtime CSS"]', '["css","tailwind"]', '["styles/app.css"]')`
      )
      .run();
    legacy.close();

    const store = new MemoryStore(":memory:");
    const first = importClaudeMemDatabase(store, legacyPath);
    expect(first.found).toBe(true);
    expect(first.importedObservations).toBe(1);
    expect(first.skippedDuplicates).toBe(0);

    // Re-running import must skip duplicates
    const second = importClaudeMemDatabase(store, legacyPath);
    expect(second.importedObservations).toBe(0);
    expect(second.skippedDuplicates).toBe(1);

    const hits = store.searchObservations({ query: "Tailwind" });
    expect(hits.length).toBe(1);
    expect(hits[0]?.harness).toBe("claude-code");

    // Auto-linking: opening a real git repo whose basename matches imported "acme/web" or "web" merges observations
    store.upsertProject({
      id: "canonical_web_id",
      name: "org/web",
      rootPath: "/Users/dev/work/web",
      gitRemote: "github.com/org/web",
    });
    // Also test direct basename match ("pyxis" -> "zolve/pyxis")
    store.upsertProject({ id: "legacy_pyxis", name: "pyxis", rootPath: "pyxis", gitRemote: null });
    store.createObservation({
      projectId: "legacy_pyxis",
      harness: "claude-code",
      gitBranch: "main",
      type: "decision",
      title: "Use SG v2 collection options API",
      narrative: "Switched from v1 to v2.",
      files: [{ filePath: "SGService.java", action: "modified" }],
      createdAt: "2026-11-15T10:40:00.000Z",
    });
    store.upsertProject({
      id: "canonical_pyxis",
      name: "zolve-innovations/pyxis",
      rootPath: "/Users/dev/zolve/java/pyxis",
      gitRemote: "github.com/zolve-innovations/pyxis",
    });
    const bundle = store.buildContextBundle({
      id: "canonical_pyxis",
      name: "zolve-innovations/pyxis",
      rootPath: "/Users/dev/zolve/java/pyxis",
      gitRemote: "github.com/zolve-innovations/pyxis",
      gitBranch: "fix/plan",
      gitDirtyFiles: [],
    });
    expect(bundle.recentObservations.length).toBe(1);
    expect(bundle.userBanner).toContain("SGService.java");
    expect(bundle.userBanner).toContain("Use SG v2 collection options API");
    expect(bundle.userBanner).toContain("Nov 15, 2026");
    store.close();
  });

  test("renders valid macOS launchd plist XML", () => {
    const config = getDefaultConfig("/Users/dev/.ai-mem");
    const xml = renderLaunchdPlist("/Users/dev/.local/bin/ai-mem", config);
    expect(xml).toContain("<string>com.ai-mem.daemon</string>");
    expect(xml).toContain("<string>/Users/dev/.local/bin/ai-mem</string>");
    expect(xml).toContain("<string>daemon</string>");
    expect(xml).toContain("<string>run</string>");
    expect(xml).toContain("<key>RunAtLoad</key>");
  });

  test("wires Codex and Claude global configs idempotently without clobbering user entries", () => {
    const fakeHome = makeTempDir("ai-mem-fakehome-");
    const codexDir = join(fakeHome, ".codex");
    const claudeDir = join(fakeHome, ".claude");
    const { mkdirSync, readFileSync } = require("node:fs") as typeof import("node:fs");
    mkdirSync(codexDir, { recursive: true });
    mkdirSync(claudeDir, { recursive: true });

    writeFileSync(
      join(codexDir, "config.toml"),
      'model = "gpt-6.1-terra"\n\n[mcp_servers.pycharm]\nurl = "http://127.0.0.1:64462/stream"\n',
      "utf8"
    );
    writeFileSync(
      join(claudeDir, "settings.json"),
      JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "echo user-hook" }] }] } }),
      "utf8"
    );
    writeFileSync(join(fakeHome, ".claude.json"), JSON.stringify({ mcpServers: { existing: { url: "x" } } }), "utf8");

    wireCodexGlobalConfig("/usr/local/bin/ai-mem", fakeHome);
    wireCodexGlobalConfig("/usr/local/bin/ai-mem", fakeHome); // idempotent second pass

    const toml = readFileSync(join(codexDir, "config.toml"), "utf8");
    expect(toml).toContain("[mcp_servers.pycharm]");
    expect(toml.match(/\[mcp_servers\.ai-mem\]/g)?.length).toBe(1);

    const codexHooks = JSON.parse(readFileSync(join(codexDir, "hooks.json"), "utf8")) as {
      hooks: Record<string, unknown[]>;
    };
    expect(Object.keys(codexHooks.hooks)).toEqual([
      "SessionStart",
      "UserPromptSubmit",
      "PostToolUse",
      "Stop",
    ]);
    expect(codexHooks.hooks.Stop?.length).toBe(1);

    wireClaudeGlobalConfig("/usr/local/bin/ai-mem", fakeHome);
    const claudeSettings = JSON.parse(readFileSync(join(claudeDir, "settings.json"), "utf8")) as {
      hooks: { Stop: Array<{ hooks: Array<{ command: string }> }> };
    };
    expect(claudeSettings.hooks.Stop.length).toBe(2); // preserved user-hook + added ai-mem

    // Pi wiring preserves existing AGENTS.md content and installs native extension + skill
    const piDir = join(fakeHome, ".pi", "agent");
    mkdirSync(piDir, { recursive: true });
    writeFileSync(join(piDir, "AGENTS.md"), "# User Pi Rules\nAlways keep diffs small.\n", "utf8");
    wirePiGlobalConfig("/usr/local/bin/ai-mem", fakeHome);
    wirePiGlobalConfig("/usr/local/bin/ai-mem", fakeHome); // idempotent second pass

    const piAgents = readFileSync(join(piDir, "AGENTS.md"), "utf8");
    expect(piAgents).toContain("# User Pi Rules");
    expect(piAgents.match(/<!-- ai-mem:start -->/g)?.length).toBe(1);
    const piExt = readFileSync(join(piDir, "extensions", "ai-mem.ts"), "utf8");
    expect(piExt).toContain('"/usr/local/bin/ai-mem"');
    expect(piExt).toContain("mem_handoff");

    const checks = checkInstalledPlugins(fakeHome);
    const codexCheck = checks.find((c) => c.harness === "codex-cli");
    const claudeCheck = checks.find((c) => c.harness === "claude-code");
    const piCheck = checks.find((c) => c.harness === "pi");
    expect(codexCheck?.hasHooks).toBe(true);
    expect(codexCheck?.hasMcp).toBe(true);
    expect(claudeCheck?.hasHooks).toBe(true);
    expect(claudeCheck?.hasMcp).toBe(true);
    expect(piCheck?.installed).toBe(true);
    expect(piCheck?.hasHooks).toBe(true);
    expect(piCheck?.hasMcp).toBe(true);
  });
});
