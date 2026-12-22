import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  disableAutoImport,
  exportProjectMemory,
  getDefaultConfig,
  importClaudeCodeMemory,
  importClaudeMemDatabase,
  inspectExportFile,
  loadConfig,
  MemoryStore,
} from "@ai-mem/core";
import { createDaemonFetchHandler, MemoryEngine } from "@ai-mem/daemon";
import { runAutoImport } from "../packages/daemon/src/auto-import.ts";

const tempDirs: string[] = [];
function makeTempDir(): string {
  // realpath: macOS temp dirs are symlinks, and git reports the resolved path
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "ai-mem-imp-")));
  tempDirs.push(dir);
  return dir;
}
afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

const encode = (path: string) => path.replace(/[^A-Za-z0-9]/g, "-");

function makeRepo(root: string, remote?: string): void {
  mkdirSync(root, { recursive: true });
  Bun.spawnSync(["git", "init", "-q", root]);
  if (remote) Bun.spawnSync(["git", "-C", root, "remote", "add", "origin", remote]);
}

function makeClaudeMemDb(path: string, rows: Array<[project: string, title: string, at: string]>) {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path, { create: true });
  db.run(
    "CREATE TABLE IF NOT EXISTS observations (id INTEGER PRIMARY KEY, project TEXT, title TEXT, created_at TEXT)"
  );
  const insert = db.query("INSERT INTO observations (project, title, created_at) VALUES (?, ?, ?)");
  for (const row of rows) insert.run(...row);
  db.close();
}

describe("Claude Code memory importer", () => {
  test("imports memory files and CLAUDE.md under the real repo", () => {
    const dir = makeTempDir();
    const claudeDir = join(dir, ".claude");
    const repo = join(dir, "work", "my-app.web");
    makeRepo(repo, "https://github.com/acme/my-app.git");
    write(join(repo, "CLAUDE.md"), "Always run the linter.");
    write(join(repo, "CLAUDE.local.md"), "personal override");
    // No transcript here, so the path must be recovered from the ambiguous folder name
    const memory = join(claudeDir, "projects", encode(repo), "memory");
    write(join(memory, "MEMORY.md"), "# Index\n\n- [Testing](testing.md) — use real db\n");
    write(
      join(memory, "testing.md"),
      '---\nname: testing\ndescription: "Use a real database in tests"\nmetadata:\n  type: feedback\n---\n\nMocks hid a broken migration.\n'
    );
    write(
      join(claudeDir, "CLAUDE.md"),
      "Prefer tabs.\n<!-- ai-mem:start -->\nmanaged rules\n<!-- ai-mem:end -->\n"
    );

    const store = new MemoryStore(":memory:");
    const res = importClaudeCodeMemory(store, claudeDir);
    expect(res).toMatchObject({ found: true, imported: 3, updated: 0 });

    const projects = store.listProjectSummaries();
    expect(projects.map((p) => p.name).sort()).toEqual(["Claude Code (global)", "acme/my-app"]);
    const app = projects.find((p) => p.name === "acme/my-app")!;
    expect(app.observationCount).toBe(2);

    const all = store.getObservationsByIds(store.searchObservations({ limit: 50 }).map((o) => o.id));
    const note = all.find((o) => o.title === "Use a real database in tests")!;
    expect(note.type).toBe("convention");
    expect(note.narrative).toBe("Mocks hid a broken migration.");
    const text = all.map((o) => o.narrative).join("\n");
    expect(text).toContain("Prefer tabs.");
    expect(text).not.toContain("managed rules");
    expect(text).not.toContain("personal override");
    store.close();
  });

  test("re-runs skip unchanged files, replace edited ones, and respect deletions", () => {
    const claudeDir = join(makeTempDir(), ".claude");
    const file = join(claudeDir, "projects", "-gone-repo", "memory", "a.md");
    write(file, "# First\nversion one");
    const store = new MemoryStore(":memory:");

    expect(importClaudeCodeMemory(store, claudeDir).imported).toBe(1);
    expect(importClaudeCodeMemory(store, claudeDir)).toMatchObject({ imported: 0, unchanged: 1 });

    write(file, "# First\nversion two");
    expect(importClaudeCodeMemory(store, claudeDir)).toMatchObject({ imported: 0, updated: 1 });
    const rows = store.searchObservations();
    expect(rows.length).toBe(1);
    expect(store.getObservationsByIds([rows[0]!.id])[0]!.narrative).toContain("version two");

    store.deleteObservation(rows[0]!.id);
    importClaudeCodeMemory(store, claudeDir);
    expect(store.searchObservations().length).toBe(0);
    store.close();
  });

  test("uses the transcript cwd when the repo no longer exists", () => {
    const claudeDir = join(makeTempDir(), ".claude");
    const projectDir = join(claudeDir, "projects", "-old-place-my-app");
    write(join(projectDir, "s.jsonl"), '{"type":"user","cwd":"/old/place/my-app"}\n');
    write(join(projectDir, "memory", "a.md"), "remember this");
    const store = new MemoryStore(":memory:");
    importClaudeCodeMemory(store, claudeDir);
    expect(store.listProjects()[0]).toMatchObject({ name: "my-app", rootPath: "/old/place/my-app" });
    store.close();
  });

  test("keeps same-named local repos apart and dedupes copied CLAUDE.md files", () => {
    const dir = makeTempDir();
    const claudeDir = join(dir, ".claude");
    for (const parent of ["one", "two"]) {
      const repo = join(dir, parent, "app");
      makeRepo(repo);
      write(join(claudeDir, "projects", encode(repo), "memory", "a.md"), `note ${parent}`);
      const clone = join(dir, parent, "clone");
      makeRepo(clone, "https://github.com/acme/clone.git");
      write(join(clone, "CLAUDE.md"), "same rules");
      mkdirSync(join(claudeDir, "projects", encode(clone)), { recursive: true });
    }
    const store = new MemoryStore(":memory:");
    importClaudeCodeMemory(store, claudeDir);
    const counts = store.listProjectSummaries().map((p) => [p.name, p.observationCount]);
    expect(counts.sort()).toEqual([["acme/clone", 1], ["app", 1], ["app", 1]]);
    store.close();
  });

  test("exports leave out private notes but keep CLAUDE.md", () => {
    const dir = makeTempDir();
    const claudeDir = join(dir, ".claude");
    const repo = join(dir, "repo");
    makeRepo(repo, "https://github.com/acme/repo.git");
    write(join(repo, "CLAUDE.md"), "shared rules");
    write(join(claudeDir, "projects", encode(repo), "memory", "me.md"), "private note");
    const store = new MemoryStore(":memory:");
    importClaudeCodeMemory(store, claudeDir);
    const outputPath = join(dir, "out.aimem.db");
    exportProjectMemory(store, { projectId: store.listProjects()[0]!.id, outputPath });
    expect(inspectExportFile(outputPath).meta.observationCount).toBe(1);
    expect(readFileSync(outputPath).includes("private note")).toBe(false);
    store.close();
  });
});

describe("automatic import", () => {
  test("old repos are listed before any chat, and viewers are told to refresh", async () => {
    const dir = makeTempDir();
    const claudeMemPath = join(dir, "claude-mem.db");
    makeClaudeMemDb(claudeMemPath, [
      ["oldrepo", "old memory", "2020-01-01T00:00:00Z"],
      ...Array.from(
        { length: 120 },
        (_, i): [string, string, string] => ["busyrepo", `busy ${i}`, "2026-01-01T00:00:00Z"]
      ),
    ]);
    const engine = new MemoryEngine(getDefaultConfig(join(dir, "home")), new MemoryStore(":memory:"));
    const kinds: string[] = [];
    engine.subscribe((n) => kinds.push(n.kind));

    const sources = { claudeMemPath, claudeDir: join(dir, "missing") };
    expect(await runAutoImport(engine, undefined, sources)).toBe(121);
    expect(kinds).toEqual(["refresh"]);
    expect(await runAutoImport(engine, undefined, sources)).toBe(0);
    expect(kinds.length).toBe(1);

    const res = await createDaemonFetchHandler(engine)(new Request("http://localhost/api/projects"));
    const projects = (await res.json()) as Array<Record<string, unknown>>;
    expect(projects.find((p) => p.name === "oldrepo")).toMatchObject({
      observationCount: 1,
      latestObservationTitle: "old memory",
      harnesses: ["claude-code"],
    });
    expect(projects.find((p) => p.name === "busyrepo")?.observationCount).toBe(120);
    engine.close();
  });

  test("later claude-mem rows join the repo that was already opened", () => {
    const path = join(makeTempDir(), "claude-mem.db");
    const store = new MemoryStore(":memory:");
    makeClaudeMemDb(path, [["web", "first", "2026-01-01T00:00:00Z"]]);
    importClaudeMemDatabase(store, path);
    store.upsertProject({ id: "real", name: "acme/web", rootPath: "/w/web", gitRemote: "github.com/acme/web" });
    makeClaudeMemDb(path, [["web", "second", "2026-01-02T00:00:00Z"]]);
    importClaudeMemDatabase(store, path);
    expect(store.listProjectSummaries().map((p) => [p.id, p.observationCount])).toEqual([["real", 2]]);
    store.close();
  });

  test("--no-import is saved and honored", async () => {
    const dir = makeTempDir();
    const home = join(dir, "home");
    disableAutoImport(getDefaultConfig(home));
    const config = loadConfig(home);
    expect(config.autoImport).toEqual({ claudeMem: false, claudeCode: false });

    const claudeDir = join(dir, ".claude");
    write(join(claudeDir, "CLAUDE.md"), "rules");
    expect(existsSync(claudeDir)).toBe(true);
    const engine = new MemoryEngine(config, new MemoryStore(":memory:"));
    expect(await runAutoImport(engine, undefined, { claudeDir })).toBe(0);
    engine.close();
  });
});
