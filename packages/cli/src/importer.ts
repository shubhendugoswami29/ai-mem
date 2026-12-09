import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  computeProjectId,
  type MemoryStore,
  type ObservationFile,
  type ObservationType,
} from "@ai-mem/core";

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
 * Migrates historical observations from an existing ~/.claude-mem/claude-mem.db
 * into ai-mem's unified cross-harness SQLite store. Idempotent across re-runs.
 */
export function importClaudeMemDatabase(
  targetStore: MemoryStore,
  sourcePath = join(homedir(), ".claude-mem", "claude-mem.db")
): ImportClaudeMemResult {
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

    for (const row of rows) {
      const externalKey = `claude_mem_obs:${String(row.id ?? `${row.title}:${row.created_at}`)}`;
      const already = targetStore.db
        .query("SELECT 1 FROM kv_meta WHERE key = ?1")
        .get(externalKey);
      if (already) {
        skipped++;
        continue;
      }

      const projectName = String(row.project || row.project_name || "imported-claude-mem");
      const rootPath = String(row.project_path || row.cwd || projectName);
      const projectId = computeProjectId(null, rootPath);
      projectSet.add(projectId);

      targetStore.upsertProject({
        id: projectId,
        name: projectName,
        rootPath,
        gitRemote: null,
      });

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
