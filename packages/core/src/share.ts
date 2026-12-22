import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { redactText } from "./redactor.ts";
import { CLAUDE_AUTO_MEMORY_CONCEPT } from "./importers/claude-code.ts";
import type { MemoryStore } from "./store.ts";
import type {
  HandoffCard,
  HarnessName,
  ObservationFile,
  ObservationRecord,
  ObservationType,
  ProjectInfo,
} from "./types.ts";
import { AI_MEM_VERSION } from "./updater.ts";

export const EXPORT_SCHEMA_VERSION = 1;

export interface ExportMetadata {
  exportId: string;
  exportSequence: number;
  schemaVersion: number;
  aiMemVersion: string;
  exportedAt: string;
  sourceProjectId: string;
  sourceProjectName: string;
  sourceGitRemote: string | null;
  gitBranch: string | null;
  fromObservationId: number | null;
  untilObservationId: number | null;
  fromTimestamp: string | null;
  untilTimestamp: string | null;
  observationCount: number;
  handoffCount: number;
}

export interface ExportHistoryRecord extends ExportMetadata {
  filePath: string | null;
}

export interface ExportBundlePreview {
  meta: ExportMetadata;
  observations: Array<{
    id: number;
    harness: HarnessName;
    gitBranch: string;
    type: ObservationType;
    title: string;
    narrative: string;
    facts: string[];
    concepts: string[];
    files: ObservationFile[];
    tokenCount: number;
    createdAt: string;
  }>;
  handoffs: Array<{
    gitBranch: string;
    lastHarness: HarnessName;
    goal: string;
    completed: string[];
    blockers: string[];
    decisions: string[];
    touchedFiles: string[];
    updatedAt: string;
  }>;
}

export interface ExportProjectOptions {
  projectId: string;
  outputPath: string;
  gitBranch?: string;
  sinceLast?: boolean;
  recordHistory?: boolean;
}

export interface ExportProjectResult {
  outputPath: string;
  meta: ExportMetadata;
}

export interface ImportProjectOptions {
  targetProjectId?: string;
  targetProject?: Pick<ProjectInfo, "id" | "name" | "rootPath" | "gitRemote">;
  mergeHandoffs?: boolean;
}

export interface ImportProjectResult {
  targetProjectId: string;
  targetProjectName: string;
  meta: ExportMetadata;
  importedObservations: number;
  skippedDuplicates: number;
  importedHandoffs: number;
  skippedHandoffs: number;
}

const EXPORT_SCHEMA_SQL = `
CREATE TABLE export_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  export_id TEXT NOT NULL,
  export_sequence INTEGER NOT NULL,
  schema_version INTEGER NOT NULL,
  ai_mem_version TEXT NOT NULL,
  exported_at TEXT NOT NULL,
  source_project_id TEXT NOT NULL,
  source_project_name TEXT NOT NULL,
  source_git_remote TEXT,
  git_branch TEXT,
  from_observation_id INTEGER,
  until_observation_id INTEGER,
  from_timestamp TEXT,
  until_timestamp TEXT,
  observation_count INTEGER NOT NULL,
  handoff_count INTEGER NOT NULL
);

CREATE TABLE observations (
  id INTEGER PRIMARY KEY,
  harness TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  narrative TEXT NOT NULL,
  facts_json TEXT NOT NULL DEFAULT '[]',
  concepts_json TEXT NOT NULL DEFAULT '[]',
  token_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE observation_files (
  observation_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  action TEXT NOT NULL,
  FOREIGN KEY(observation_id) REFERENCES observations(id) ON DELETE CASCADE
);

CREATE TABLE handoffs (
  git_branch TEXT PRIMARY KEY,
  last_harness TEXT NOT NULL,
  goal TEXT NOT NULL,
  completed_json TEXT NOT NULL DEFAULT '[]',
  blockers_json TEXT NOT NULL DEFAULT '[]',
  decisions_json TEXT NOT NULL DEFAULT '[]',
  touched_files_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL
);
`;

const SQLITE_MAGIC = "SQLite format 3\0";

export function isValidSqliteBytes(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 16) return false;
  for (let i = 0; i < 16; i++) {
    if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

export function sanitizeFileSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "repo"
  );
}

export function buildDefaultExportFilename(projectName: string, sequence: number, exportedAt = new Date()): string {
  const slug = sanitizeFileSlug(projectName.replace(/\//g, "-"));
  const datePart = exportedAt.toISOString().slice(0, 10);
  return `${slug}-v${sequence}-${datePart}.aimem.db`;
}

export function listExportHistory(store: MemoryStore, projectId?: string): ExportHistoryRecord[] {
  const sql = projectId
    ? `SELECT * FROM export_history WHERE project_id = ?1 ORDER BY export_sequence DESC, exported_at DESC`
    : `SELECT * FROM export_history ORDER BY exported_at DESC LIMIT 50`;
  const rows = (projectId ? store.db.query(sql).all(projectId) : store.db.query(sql).all()) as Array<{
    id: string;
    project_id: string;
    export_sequence: number;
    ai_mem_version: string;
    schema_version: number;
    git_branch: string | null;
    from_observation_id: number | null;
    until_observation_id: number | null;
    from_timestamp: string | null;
    until_timestamp: string | null;
    observation_count: number;
    handoff_count: number;
    file_path: string | null;
    exported_at: string;
  }>;

  const projectNames = new Map<string, { name: string; gitRemote: string | null }>();
  for (const p of store.listProjects()) {
    projectNames.set(p.id, { name: p.name, gitRemote: p.gitRemote });
  }

  return rows.map((r) => {
    const proj = projectNames.get(r.project_id);
    return {
      exportId: r.id,
      exportSequence: r.export_sequence,
      schemaVersion: r.schema_version,
      aiMemVersion: r.ai_mem_version,
      exportedAt: r.exported_at,
      sourceProjectId: r.project_id,
      sourceProjectName: proj?.name ?? r.project_id,
      sourceGitRemote: proj?.gitRemote ?? null,
      gitBranch: r.git_branch,
      fromObservationId: r.from_observation_id,
      untilObservationId: r.until_observation_id,
      fromTimestamp: r.from_timestamp,
      untilTimestamp: r.until_timestamp,
      observationCount: r.observation_count,
      handoffCount: r.handoff_count,
      filePath: r.file_path,
    };
  });
}

export function exportProjectMemory(
  store: MemoryStore,
  options: ExportProjectOptions
): ExportProjectResult {
  const project = store.listProjects().find((p) => p.id === options.projectId);
  if (!project) {
    throw new Error(`Project not found: ${options.projectId}`);
  }

  const prevExport = listExportHistory(store, project.id)[0] ?? null;
  const exportSequence = (prevExport?.exportSequence ?? 0) + 1;
  const sinceObsId = options.sinceLast && prevExport?.untilObservationId ? prevExport.untilObservationId : 0;

  // Exports are made to be shared, so Claude's private notes about the user stay out
  const clauses: string[] = ["project_id = ?", "concepts_json NOT LIKE ?"];
  const params: Array<string | number> = [project.id, `%"${CLAUDE_AUTO_MEMORY_CONCEPT}"%`];
  if (options.gitBranch) {
    clauses.push("git_branch = ?");
    params.push(options.gitBranch);
  }
  if (sinceObsId > 0) {
    clauses.push("id > ?");
    params.push(sinceObsId);
  }

  const obsRows = store.db
    .query(
      `SELECT id, harness, git_branch, type, title, narrative, facts_json, concepts_json, token_count, created_at
       FROM observations
       WHERE ${clauses.join(" AND ")}
       ORDER BY created_at ASC, id ASC`
    )
    .all(...params) as Array<{
    id: number;
    harness: HarnessName;
    git_branch: string;
    type: ObservationType;
    title: string;
    narrative: string;
    facts_json: string;
    concepts_json: string;
    token_count: number;
    created_at: string;
  }>;

  const obsIds = obsRows.map((r) => r.id);
  const filesByObs = new Map<number, ObservationFile[]>();
  if (obsIds.length > 0) {
    const placeholders = obsIds.map(() => "?").join(",");
    const fileRows = store.db
      .query(
        `SELECT observation_id, file_path, action FROM observation_files WHERE observation_id IN (${placeholders})`
      )
      .all(...obsIds) as Array<{
      observation_id: number;
      file_path: string;
      action: ObservationFile["action"];
    }>;
    for (const f of fileRows) {
      const list = filesByObs.get(f.observation_id) ?? [];
      list.push({ filePath: f.file_path, action: f.action });
      filesByObs.set(f.observation_id, list);
    }
  }

  const handoffs = store
    .listHandoffs(project.id)
    .filter((h) => !options.gitBranch || h.gitBranch === options.gitBranch);

  const exportedAt = new Date().toISOString();
  const exportId = randomUUID();

  const fromObservationId = obsRows.length > 0 ? obsRows[0]!.id : null;
  const untilObservationId = obsRows.length > 0 ? obsRows[obsRows.length - 1]!.id : null;

  const allTimestamps = [
    ...obsRows.map((o) => o.created_at),
    ...handoffs.map((h) => h.updatedAt),
  ].sort();
  const fromTimestamp = allTimestamps.length > 0 ? allTimestamps[0]! : null;
  const untilTimestamp = allTimestamps.length > 0 ? allTimestamps[allTimestamps.length - 1]! : null;

  const meta: ExportMetadata = {
    exportId,
    exportSequence,
    schemaVersion: EXPORT_SCHEMA_VERSION,
    aiMemVersion: AI_MEM_VERSION,
    exportedAt,
    sourceProjectId: project.id,
    sourceProjectName: project.name,
    sourceGitRemote: project.gitRemote,
    gitBranch: options.gitBranch ?? null,
    fromObservationId,
    untilObservationId,
    fromTimestamp,
    untilTimestamp,
    observationCount: obsRows.length,
    handoffCount: handoffs.length,
  };

  mkdirSync(dirname(options.outputPath), { recursive: true });
  if (existsSync(options.outputPath)) {
    unlinkSync(options.outputPath);
  }

  // Standard DELETE journal mode so the exported SQLite file is a single portable file
  const outDb = new Database(options.outputPath, { create: true });
  try {
    outDb.run("PRAGMA journal_mode = DELETE;");
    outDb.run("PRAGMA synchronous = FULL;");
    outDb.run("PRAGMA foreign_keys = ON;");
    outDb.run(EXPORT_SCHEMA_SQL);

    const writeTx = outDb.transaction(() => {
      outDb
        .query(
          `INSERT INTO export_meta
            (id, export_id, export_sequence, schema_version, ai_mem_version, exported_at,
             source_project_id, source_project_name, source_git_remote, git_branch,
             from_observation_id, until_observation_id, from_timestamp, until_timestamp,
             observation_count, handoff_count)
           VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15)`
        )
        .run(
          meta.exportId,
          meta.exportSequence,
          meta.schemaVersion,
          meta.aiMemVersion,
          meta.exportedAt,
          meta.sourceProjectId,
          meta.sourceProjectName,
          meta.sourceGitRemote,
          meta.gitBranch,
          meta.fromObservationId,
          meta.untilObservationId,
          meta.fromTimestamp,
          meta.untilTimestamp,
          meta.observationCount,
          meta.handoffCount
        );

      const insObs = outDb.query(
        `INSERT INTO observations
          (id, harness, git_branch, type, title, narrative, facts_json, concepts_json, token_count, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`
      );
      const insFile = outDb.query(
        `INSERT INTO observation_files (observation_id, file_path, action) VALUES (?1, ?2, ?3)`
      );

      for (const o of obsRows) {
        const cleanFacts = (JSON.parse(o.facts_json) as string[]).map((f) => redactText(f));
        const cleanConcepts = JSON.parse(o.concepts_json) as string[];
        insObs.run(
          o.id,
          o.harness,
          o.git_branch,
          o.type,
          redactText(o.title),
          redactText(o.narrative),
          JSON.stringify(cleanFacts),
          JSON.stringify(cleanConcepts),
          o.token_count,
          o.created_at
        );
        for (const f of filesByObs.get(o.id) ?? []) {
          insFile.run(o.id, f.filePath, f.action);
        }
      }

      const insHandoff = outDb.query(
        `INSERT INTO handoffs
          (git_branch, last_harness, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`
      );
      for (const h of handoffs) {
        insHandoff.run(
          h.gitBranch,
          h.lastHarness,
          redactText(h.goal),
          JSON.stringify(h.completed.map((c) => redactText(c))),
          JSON.stringify(h.blockers.map((b) => redactText(b))),
          JSON.stringify(h.decisions.map((d) => redactText(d))),
          JSON.stringify(h.touchedFiles),
          h.updatedAt
        );
      }
    });

    writeTx();
  } finally {
    outDb.close();
  }

  if (options.recordHistory !== false) {
    store.db
      .query(
        `INSERT INTO export_history
          (id, project_id, export_sequence, ai_mem_version, schema_version, git_branch,
           from_observation_id, until_observation_id, from_timestamp, until_timestamp,
           observation_count, handoff_count, file_path, exported_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14)`
      )
      .run(
        meta.exportId,
        project.id,
        meta.exportSequence,
        meta.aiMemVersion,
        meta.schemaVersion,
        meta.gitBranch,
        meta.fromObservationId,
        meta.untilObservationId,
        meta.fromTimestamp,
        meta.untilTimestamp,
        meta.observationCount,
        meta.handoffCount,
        options.outputPath,
        meta.exportedAt
      );
  }

  return { outputPath: options.outputPath, meta };
}

export function inspectExportFile(filePath: string): ExportBundlePreview {
  if (!existsSync(filePath)) {
    throw new Error(`Export file not found: ${filePath}`);
  }

  const db = new Database(filePath, { readonly: true });
  try {
    const metaRow = db.query("SELECT * FROM export_meta WHERE id = 1").get() as {
      export_id: string;
      export_sequence: number;
      schema_version: number;
      ai_mem_version: string;
      exported_at: string;
      source_project_id: string;
      source_project_name: string;
      source_git_remote: string | null;
      git_branch: string | null;
      from_observation_id: number | null;
      until_observation_id: number | null;
      from_timestamp: string | null;
      until_timestamp: string | null;
      observation_count: number;
      handoff_count: number;
    } | null;

    if (!metaRow) {
      throw new Error("Invalid ai-mem export file: missing export_meta table or metadata row.");
    }

    const obsRows = db
      .query(
        `SELECT id, harness, git_branch, type, title, narrative, facts_json, concepts_json, token_count, created_at
         FROM observations ORDER BY created_at DESC, id DESC`
      )
      .all() as Array<{
      id: number;
      harness: HarnessName;
      git_branch: string;
      type: ObservationType;
      title: string;
      narrative: string;
      facts_json: string;
      concepts_json: string;
      token_count: number;
      created_at: string;
    }>;

    const fileRows = db
      .query("SELECT observation_id, file_path, action FROM observation_files")
      .all() as Array<{
      observation_id: number;
      file_path: string;
      action: ObservationFile["action"];
    }>;
    const filesMap = new Map<number, ObservationFile[]>();
    for (const f of fileRows) {
      const list = filesMap.get(f.observation_id) ?? [];
      list.push({ filePath: f.file_path, action: f.action });
      filesMap.set(f.observation_id, list);
    }

    const handoffRows = db
      .query("SELECT * FROM handoffs ORDER BY updated_at DESC")
      .all() as Array<{
      git_branch: string;
      last_harness: HarnessName;
      goal: string;
      completed_json: string;
      blockers_json: string;
      decisions_json: string;
      touched_files_json: string;
      updated_at: string;
    }>;

    const meta: ExportMetadata = {
      exportId: metaRow.export_id,
      exportSequence: metaRow.export_sequence,
      schemaVersion: metaRow.schema_version,
      aiMemVersion: metaRow.ai_mem_version,
      exportedAt: metaRow.exported_at,
      sourceProjectId: metaRow.source_project_id,
      sourceProjectName: metaRow.source_project_name,
      sourceGitRemote: metaRow.source_git_remote,
      gitBranch: metaRow.git_branch,
      fromObservationId: metaRow.from_observation_id,
      untilObservationId: metaRow.until_observation_id,
      fromTimestamp: metaRow.from_timestamp,
      untilTimestamp: metaRow.until_timestamp,
      observationCount: obsRows.length,
      handoffCount: handoffRows.length,
    };

    return {
      meta,
      observations: obsRows.map((o) => ({
        id: o.id,
        harness: o.harness,
        gitBranch: o.git_branch,
        type: o.type,
        title: o.title,
        narrative: o.narrative,
        facts: JSON.parse(o.facts_json) as string[],
        concepts: JSON.parse(o.concepts_json) as string[],
        files: filesMap.get(o.id) ?? [],
        tokenCount: o.token_count,
        createdAt: o.created_at,
      })),
      handoffs: handoffRows.map((h) => ({
        gitBranch: h.git_branch,
        lastHarness: h.last_harness,
        goal: h.goal,
        completed: JSON.parse(h.completed_json) as string[],
        blockers: JSON.parse(h.blockers_json) as string[],
        decisions: JSON.parse(h.decisions_json) as string[],
        touchedFiles: JSON.parse(h.touched_files_json) as string[],
        updatedAt: h.updated_at,
      })),
    };
  } finally {
    db.close();
  }
}

export function withTempSqliteBuffer<T>(bytes: Uint8Array, fn: (tempPath: string) => T): T {
  if (!isValidSqliteBytes(bytes)) {
    throw new Error("Uploaded file is not a valid SQLite 3 (.aimem.db) database.");
  }
  const tempPath = join(tmpdir(), `ai-mem-share-${process.pid}-${randomUUID().slice(0, 8)}.db`);
  writeFileSync(tempPath, bytes);
  try {
    return fn(tempPath);
  } finally {
    try {
      rmSync(tempPath, { force: true });
    } catch {
      // ignore
    }
  }
}

export function inspectExportBuffer(bytes: Uint8Array): ExportBundlePreview {
  return withTempSqliteBuffer(bytes, (tempPath) => inspectExportFile(tempPath));
}

export function importExportFile(
  store: MemoryStore,
  filePath: string,
  options: ImportProjectOptions
): ImportProjectResult {
  const preview = inspectExportFile(filePath);

  let targetProjectId: string;
  let targetProjectName: string;

  if (options.targetProject) {
    store.upsertProject(options.targetProject);
    targetProjectId = options.targetProject.id;
    targetProjectName = options.targetProject.name;
  } else if (options.targetProjectId) {
    const existing = store.listProjects().find((p) => p.id === options.targetProjectId);
    if (!existing) {
      throw new Error(`Target project not found: ${options.targetProjectId}`);
    }
    targetProjectId = existing.id;
    targetProjectName = existing.name;
  } else {
    throw new Error("Either targetProjectId or targetProject must be provided for import.");
  }

  // Build deduplication set for existing observations in target project
  const existingRows = store.db
    .query("SELECT title, created_at, harness FROM observations WHERE project_id = ?1")
    .all(targetProjectId) as Array<{ title: string; created_at: string; harness: string }>;
  const existingKeys = new Set(
    existingRows.map((r) => `${r.harness}::${r.created_at}::${r.title.trim().toLowerCase()}`)
  );

  let importedObservations = 0;
  let skippedDuplicates = 0;

  // Insert chronologically (oldest -> newest)
  const chronological = [...preview.observations].reverse();
  for (const obs of chronological) {
    const key = `${obs.harness}::${obs.createdAt}::${obs.title.trim().toLowerCase()}`;
    if (existingKeys.has(key)) {
      skippedDuplicates++;
      continue;
    }
    store.createObservation({
      projectId: targetProjectId,
      harness: obs.harness,
      gitBranch: obs.gitBranch,
      type: obs.type,
      title: obs.title,
      narrative: obs.narrative,
      facts: obs.facts,
      concepts: obs.concepts,
      files: obs.files,
      createdAt: obs.createdAt,
    });
    existingKeys.add(key);
    importedObservations++;
  }

  let importedHandoffs = 0;
  let skippedHandoffs = 0;
  if (options.mergeHandoffs !== false) {
    for (const h of preview.handoffs) {
      const existing = store.getHandoff(targetProjectId, h.gitBranch);
      if (existing && Date.parse(existing.updatedAt) >= Date.parse(h.updatedAt)) {
        skippedHandoffs++;
        continue;
      }
      store.upsertHandoff({
        projectId: targetProjectId,
        gitBranch: h.gitBranch,
        lastHarness: h.lastHarness,
        goal: h.goal,
        completed: Array.from(new Set([...(existing?.completed ?? []), ...h.completed])).slice(-8),
        blockers: h.blockers,
        decisions: Array.from(new Set([...(existing?.decisions ?? []), ...h.decisions])).slice(-8),
        touchedFiles: Array.from(new Set([...h.touchedFiles, ...(existing?.touchedFiles ?? [])])).slice(0, 14),
      });
      importedHandoffs++;
    }
  }

  return {
    targetProjectId,
    targetProjectName,
    meta: preview.meta,
    importedObservations,
    skippedDuplicates,
    importedHandoffs,
    skippedHandoffs,
  };
}

export function importExportBuffer(
  store: MemoryStore,
  bytes: Uint8Array,
  options: ImportProjectOptions
): ImportProjectResult {
  return withTempSqliteBuffer(bytes, (tempPath) => importExportFile(store, tempPath, options));
}
