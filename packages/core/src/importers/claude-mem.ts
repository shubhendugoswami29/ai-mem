import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { computeProjectId } from "../project.ts";
import type { MemoryStore } from "../store.ts";
import type { ObservationFile, ObservationType } from "../types.ts";
import { drain, drainAsync } from "./steps.ts";

export interface ImportClaudeMemResult {
  sourcePath: string;
  found: boolean;
  importedObservations: number;
  skippedDuplicates: number;
  projectsDiscovered: number;
}

const VALID_TYPES = new Set<ObservationType>([
  "decision",
  "bugfix",
  "discovery",
  "refactor",
  "convention",
  "gotcha",
  "handoff",
  "note",
]);

function claudeMemKey(row: Record<string, unknown>): string {
  return `claude_mem_obs:${String(row.id ?? `${row.title}:${row.created_at}`)}`;
}

function mapObservationType(raw?: string | null): ObservationType {
  const lower = (raw || "").toLowerCase().trim();
  if (VALID_TYPES.has(lower as ObservationType)) return lower as ObservationType;
  if (lower.includes("fix") || lower.includes("bug")) return "bugfix";
  if (lower.includes("decid") || lower.includes("arch")) return "decision";
  if (lower.includes("refact") || lower.includes("change") || lower.includes("feature")) return "refactor";
  if (lower.includes("discov") || lower.includes("learn")) return "discovery";
  return "note";
}

function parseJsonStringArray(raw?: unknown): string[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) return parsed.map(String).filter(Boolean);
    } catch {
      return trimmed
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return [];
}

/**
 * Picks the project an imported row belongs to. Reuses the already-opened repo (or an earlier
 * import) of the same name, so later imports don't create a second card for the same repo.
 */
function resolveImportProjectId(store: MemoryStore, name: string, rootPath: string): string {
  if (isAbsolute(rootPath)) {
    const sameRoot = store.db
      .query("SELECT id FROM projects WHERE root_path = ?1 LIMIT 1")
      .get(rootPath) as { id: string } | null;
    if (sameRoot) return sameRoot.id;
  } else {
    const lower = name.toLowerCase();
    const projects = store.listProjects();
    const opened = projects.filter(
      (p) =>
        isAbsolute(p.rootPath) &&
        [p.name.toLowerCase(), p.name.split("/").pop()!.toLowerCase()].includes(lower)
    );
    if (opened.length === 1) return opened[0]!.id;
    const earlierImport = projects.find((p) => p.name === name && p.rootPath === rootPath);
    if (earlierImport) return earlierImport.id;
  }

  const id = computeProjectId(null, rootPath);
  store.upsertProject({ id, name, rootPath, gitRemote: null });
  return id;
}

/**
 * Migrates historical observations from an existing ~/.claude-mem/claude-mem.db
 * into ai-mem's unified cross-harness SQLite store. Idempotent across re-runs.
 */
export function importClaudeMemDatabase(
  targetStore: MemoryStore,
  sourcePath = defaultClaudeMemPath()
): ImportClaudeMemResult {
  return drain(claudeMemSteps(targetStore, sourcePath));
}

/** Same import, but yields to the event loop so the daemon keeps serving requests. */
export function importClaudeMemDatabaseAsync(
  targetStore: MemoryStore,
  sourcePath = defaultClaudeMemPath(),
  signal?: AbortSignal
): Promise<ImportClaudeMemResult> {
  return drainAsync(claudeMemSteps(targetStore, sourcePath), signal);
}

function defaultClaudeMemPath(): string {
  return join(homedir(), ".claude-mem", "claude-mem.db");
}

function* claudeMemSteps(
  targetStore: MemoryStore,
  sourcePath: string
): Generator<void, ImportClaudeMemResult> {
  if (!existsSync(sourcePath)) {
    return {
      sourcePath,
      found: false,
      importedObservations: 0,
      skippedDuplicates: 0,
      projectsDiscovered: 0,
    };
  }

  const src = new Database(sourcePath, { readonly: true });
  let imported = 0;
  let skipped = 0;
  const projectSet = new Set<string>();

  try {
    const tables = src
      .query("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all() as Array<{ name: string }>;
    const tableNames = new Set(tables.map((t) => t.name));

    if (!tableNames.has("observations")) {
      return {
        sourcePath,
        found: true,
        importedObservations: 0,
        skippedDuplicates: 0,
        projectsDiscovered: 0,
      };
    }

    const rows = src.query("SELECT * FROM observations ORDER BY id ASC").all() as Array<
      Record<string, unknown>
    >;

    const importRow = targetStore.db.transaction((row: Record<string, unknown>) => {
      const externalKey = claudeMemKey(row);
      const already = targetStore.db
        .query("SELECT 1 FROM kv_meta WHERE key = ?1")
        .get(externalKey);
      if (already) {
        skipped++;
        return;
      }

      const projectName = String(row.project || row.project_name || "imported-claude-mem");
      const rootPath = String(row.project_path || row.cwd || projectName);
      const projectId = resolveImportProjectId(targetStore, projectName, rootPath);
      projectSet.add(projectId);

      const title = String(row.title || row.subtitle || "Imported claude-mem observation").trim();
      const narrative = String(row.narrative || row.text || row.summary || title).trim();
      const facts = parseJsonStringArray(row.facts);
      const concepts = parseJsonStringArray(row.concepts);
      const modifiedFiles = parseJsonStringArray(row.files_modified).map<ObservationFile>((f) => ({
        filePath: f,
        action: "modified",
      }));
      const readFiles = parseJsonStringArray(row.files_read).map<ObservationFile>((f) => ({
        filePath: f,
        action: "read",
      }));

      const createdAt =
        typeof row.created_at === "string" && row.created_at.trim().length > 0
          ? row.created_at
          : typeof row.created_at_epoch === "number"
          ? new Date(
              row.created_at_epoch < 1_000_000_000_000
                ? row.created_at_epoch * 1000
                : row.created_at_epoch
            ).toISOString()
          : undefined;

      targetStore.createObservation({
        projectId,
        harness: "claude-code",
        gitBranch: String(row.git_branch || "main"),
        type: mapObservationType(String(row.type || "")),
        title,
        narrative,
        facts,
        concepts: [...concepts, "imported-claude-mem"],
        files: [...modifiedFiles, ...readFiles],
        createdAt,
      });

      targetStore.db
        .query(
          "INSERT OR REPLACE INTO kv_meta (key, value, updated_at) VALUES (?1, '1', ?2)"
        )
        .run(externalKey, new Date().toISOString());

      imported++;
    });

    // Fetch finished keys once so repeat runs over a large history stay cheap
    const done = new Set(
      (
        targetStore.db
          .query("SELECT key FROM kv_meta WHERE key LIKE 'claude_mem_obs:%'")
          .all() as Array<{ key: string }>
      ).map((r) => r.key)
    );
    for (const row of rows) {
      if (done.has(claudeMemKey(row))) {
        skipped++;
        continue;
      }
      // IMMEDIATE: a CLI import racing the daemon must not import the same row twice
      importRow.immediate(row);
      yield;
    }
  } finally {
    src.close();
  }

  return {
    sourcePath,
    found: true,
    importedObservations: imported,
    skippedDuplicates: skipped,
    projectsDiscovered: projectSet.size,
  };
}
