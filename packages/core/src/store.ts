import { Database } from "bun:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import {
  bufferToFloat32,
  computeLocalEmbedding,
  cosineSimilarity,
  float32ToBuffer,
} from "./embeddings.ts";
import { estimateTokens, redactObject, redactText } from "./redactor.ts";
import { formatUpdateBannerLine, readCachedUpdateStatus } from "./updater.ts";
import type {
  CanonicalEvent,
  ContextBundle,
  HandoffCard,
  HarnessName,
  ObservationFile,
  ObservationIndexRow,
  ObservationRecord,
  ObservationType,
  ProjectInfo,
  ProjectRecord,
  ProjectSummary,
  RawEventRecord,
  SearchFilter,
  SessionRecord,
} from "./types.ts";

export interface CreateObservationInput {
  projectId: string;
  sessionId?: string | null;
  harness: HarnessName;
  gitBranch: string;
  type: ObservationType;
  title: string;
  narrative: string;
  facts?: string[];
  concepts?: string[];
  files?: ObservationFile[];
  createdAt?: string;
}

export interface UpsertHandoffInput {
  projectId: string;
  gitBranch: string;
  lastHarness: HarnessName;
  lastSessionId?: string | null;
  goal: string;
  completed?: string[];
  blockers?: string[];
  decisions?: string[];
  touchedFiles?: string[];
}

export interface StoreStats {
  projects: number;
  sessions: number;
  observations: number;
  handoffs: number;
  pendingRawEvents: number;
  byHarness: Record<string, number>;
}

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS kv_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  root_path TEXT NOT NULL,
  git_remote TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  harness TEXT NOT NULL,
  external_session_id TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  model_name TEXT,
  summary TEXT,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  UNIQUE(harness, external_session_id),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE INDEX IF NOT EXISTS idx_sessions_project ON sessions(project_id, started_at DESC);

CREATE TABLE IF NOT EXISTS raw_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  harness TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  event_type TEXT NOT NULL,
  canonical_tool TEXT,
  payload_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  created_at TEXT NOT NULL,
  FOREIGN KEY(session_id) REFERENCES sessions(id)
);

CREATE INDEX IF NOT EXISTS idx_raw_events_status ON raw_events(status, id ASC);
CREATE INDEX IF NOT EXISTS idx_raw_events_session ON raw_events(session_id, id ASC);

CREATE TABLE IF NOT EXISTS observations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  session_id TEXT,
  harness TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  narrative TEXT NOT NULL,
  facts_json TEXT NOT NULL DEFAULT '[]',
  concepts_json TEXT NOT NULL DEFAULT '[]',
  token_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE INDEX IF NOT EXISTS idx_observations_project ON observations(project_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_observations_branch ON observations(project_id, git_branch, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_observations_harness ON observations(harness, created_at DESC);

CREATE TABLE IF NOT EXISTS observation_files (
  observation_id INTEGER NOT NULL,
  file_path TEXT NOT NULL,
  action TEXT NOT NULL,
  FOREIGN KEY(observation_id) REFERENCES observations(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_obs_files_path ON observation_files(file_path);
CREATE INDEX IF NOT EXISTS idx_obs_files_obs ON observation_files(observation_id);

CREATE TABLE IF NOT EXISTS handoffs (
  project_id TEXT NOT NULL,
  git_branch TEXT NOT NULL,
  last_harness TEXT NOT NULL,
  last_session_id TEXT,
  goal TEXT NOT NULL,
  completed_json TEXT NOT NULL DEFAULT '[]',
  blockers_json TEXT NOT NULL DEFAULT '[]',
  decisions_json TEXT NOT NULL DEFAULT '[]',
  touched_files_json TEXT NOT NULL DEFAULT '[]',
  updated_at TEXT NOT NULL,
  PRIMARY KEY(project_id, git_branch),
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE VIRTUAL TABLE IF NOT EXISTS observations_fts USING fts5(
  title,
  narrative,
  facts_text,
  concepts_text,
  files_text,
  content=''
);

CREATE TABLE IF NOT EXISTS observation_embeddings (
  observation_id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,
  dims INTEGER NOT NULL,
  vector BLOB NOT NULL,
  FOREIGN KEY(observation_id) REFERENCES observations(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS export_history (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  export_sequence INTEGER NOT NULL,
  ai_mem_version TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  git_branch TEXT,
  from_observation_id INTEGER,
  until_observation_id INTEGER,
  from_timestamp TEXT,
  until_timestamp TEXT,
  observation_count INTEGER NOT NULL,
  handoff_count INTEGER NOT NULL,
  file_path TEXT,
  exported_at TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id)
);

CREATE INDEX IF NOT EXISTS idx_export_history_project ON export_history(project_id, export_sequence DESC);
`;

function sanitizeFtsQuery(query: string): string {
  const tokens = query
    .trim()
    .split(/\s+/)
    .map((t) => t.replace(/[^A-Za-z0-9_./:-]/g, ""))
    .filter((t) => t.length > 0);
  if (tokens.length === 0) return "";
  return tokens.map((t) => `"${t.replace(/"/g, "")}"*`).join(" OR ");
}

function relativeTime(iso: string): string {
  const diffMs = Math.max(0, Date.now() - Date.parse(iso));
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return `${sec}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const days = Math.floor(hr / 24);
  return `${days}d ago`;
}

export class MemoryStore {
  public readonly db: Database;
  public readonly dbPath: string;

  constructor(dbPath: string) {
    this.dbPath = dbPath;
    if (dbPath !== ":memory:") {
      mkdirSync(dirname(dbPath), { recursive: true });
    }
    this.db = new Database(dbPath, { create: true });
    this.db.run("PRAGMA journal_mode = WAL;");
    this.db.run("PRAGMA synchronous = NORMAL;");
    this.db.run("PRAGMA busy_timeout = 5000;");
    this.db.run("PRAGMA foreign_keys = ON;");
    this.db.run(SCHEMA_SQL);
  }

  close(): void {
    this.db.close();
  }

  upsertProject(project: Pick<ProjectInfo, "id" | "name" | "rootPath" | "gitRemote">): ProjectRecord {
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO projects (id, name, root_path, git_remote, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           root_path = excluded.root_path,
           git_remote = COALESCE(excluded.git_remote, projects.git_remote)`
      )
      .run(project.id, project.name, project.rootPath, project.gitRemote, now);

    // Auto-link any legacy basename-only imported projects (e.g., from claude-mem: "pyxis" -> "zolve-innovations/pyxis")
    if (project.gitRemote || isAbsolute(project.rootPath)) {
      const repoBase = basename(project.rootPath).toLowerCase();
      const nameBase = (project.name.split("/").pop() || "").toLowerCase();
      const candidateNames = Array.from(new Set([repoBase, nameBase].filter(Boolean)));
      if (candidateNames.length > 0) {
        const aliases = this.db
          .query(
            `SELECT id, name, root_path FROM projects
             WHERE id != ?1 AND git_remote IS NULL`
          )
          .all(project.id) as Array<{ id: string; name: string; root_path: string }>;

        const matchingAliasIds = aliases
          .filter((a) => {
            // A real path elsewhere is a different repo that happens to share the folder name
            if (isAbsolute(a.root_path)) return a.root_path === project.rootPath;
            const lower = a.name.toLowerCase();
            return candidateNames.some((c) => lower === c || lower.startsWith(`${c}/`));
          })
          .map((a) => a.id);

        if (matchingAliasIds.length > 0) {
          const mergeTx = this.db.transaction(() => {
            for (const aliasId of matchingAliasIds) {
              this.db
                .query("UPDATE observations SET project_id = ?1 WHERE project_id = ?2")
                .run(project.id, aliasId);
              this.db
                .query("UPDATE raw_events SET project_id = ?1 WHERE project_id = ?2")
                .run(project.id, aliasId);
              this.db
                .query("UPDATE sessions SET project_id = ?1 WHERE project_id = ?2")
                .run(project.id, aliasId);
              this.db
                .query(
                  `INSERT OR IGNORE INTO handoffs
                     (project_id, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at)
                   SELECT ?1, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at
                   FROM handoffs WHERE project_id = ?2`
                )
                .run(project.id, aliasId);
              this.db.query("DELETE FROM handoffs WHERE project_id = ?1").run(aliasId);
              this.db.query("DELETE FROM projects WHERE id = ?1").run(aliasId);
            }
          });
          mergeTx();
        }
      }
    }

    const row = this.db
      .query("SELECT id, name, root_path, git_remote, created_at FROM projects WHERE id = ?1")
      .get(project.id) as {
      id: string;
      name: string;
      root_path: string;
      git_remote: string | null;
      created_at: string;
    };

    return {
      id: row.id,
      name: row.name,
      rootPath: row.root_path,
      gitRemote: row.git_remote,
      createdAt: row.created_at,
    };
  }

  listProjects(): ProjectRecord[] {
    const rows = this.db
      .query("SELECT id, name, root_path, git_remote, created_at FROM projects ORDER BY created_at DESC")
      .all() as Array<{
      id: string;
      name: string;
      root_path: string;
      git_remote: string | null;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      rootPath: r.root_path,
      gitRemote: r.git_remote,
      createdAt: r.created_at,
    }));
  }

  listProjectSummaries(): ProjectSummary[] {
    const totals = this.db
      .query(
        `SELECT p.id,
           (SELECT COUNT(*) FROM observations o WHERE o.project_id = p.id) AS observations,
           (SELECT COUNT(*) FROM handoffs h WHERE h.project_id = p.id) AS handoffs,
           (SELECT o.id FROM observations o WHERE o.project_id = p.id
             ORDER BY o.created_at DESC, o.id DESC LIMIT 1) AS latest_id
         FROM projects p`
      )
      .all() as Array<{ id: string; observations: number; handoffs: number; latest_id: number | null }>;
    const totalsById = new Map(totals.map((t) => [t.id, t]));

    const groups = this.db
      .query(
        `SELECT project_id, harness, git_branch FROM observations
         GROUP BY project_id, harness, git_branch
         ORDER BY MAX(created_at) DESC`
      )
      .all() as Array<{ project_id: string; harness: HarnessName; git_branch: string }>;

    const latest = this.db.query("SELECT title, created_at FROM observations WHERE id = ?1");

    return this.listProjects().map((project) => {
      const t = totalsById.get(project.id);
      const own = groups.filter((g) => g.project_id === project.id);
      const newest = t?.latest_id
        ? (latest.get(t.latest_id) as { title: string; created_at: string } | null)
        : null;
      return {
        ...project,
        observationCount: t?.observations ?? 0,
        handoffCount: t?.handoffs ?? 0,
        latestObservationAt: newest?.created_at ?? null,
        latestObservationTitle: newest?.title ?? null,
        harnesses: Array.from(new Set(own.map((g) => g.harness))),
        branches: Array.from(new Set(own.map((g) => g.git_branch))),
      };
    });
  }

  upsertSession(input: {
    projectId: string;
    harness: HarnessName;
    externalSessionId: string;
    gitBranch: string;
    modelName?: string;
  }): SessionRecord {
    const existing = this.db
      .query(
        `SELECT id, project_id, harness, external_session_id, git_branch, model_name, summary, started_at, ended_at
         FROM sessions WHERE harness = ?1 AND external_session_id = ?2`
      )
      .get(input.harness, input.externalSessionId) as {
      id: string;
      project_id: string;
      harness: HarnessName;
      external_session_id: string;
      git_branch: string;
      model_name: string | null;
      summary: string | null;
      started_at: string;
      ended_at: string | null;
    } | null;

    if (existing) {
      if (input.gitBranch !== existing.git_branch || (input.modelName && input.modelName !== existing.model_name)) {
        this.db
          .query(
            `UPDATE sessions SET git_branch = ?1, model_name = COALESCE(?2, model_name) WHERE id = ?3`
          )
          .run(input.gitBranch, input.modelName ?? null, existing.id);
      }
      return {
        id: existing.id,
        projectId: existing.project_id,
        harness: existing.harness,
        externalSessionId: existing.external_session_id,
        gitBranch: input.gitBranch,
        modelName: input.modelName ?? existing.model_name,
        summary: existing.summary,
        startedAt: existing.started_at,
        endedAt: existing.ended_at,
      };
    }

    const id = randomUUID();
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO sessions (id, project_id, harness, external_session_id, git_branch, model_name, started_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`
      )
      .run(
        id,
        input.projectId,
        input.harness,
        input.externalSessionId,
        input.gitBranch,
        input.modelName ?? null,
        now
      );

    return {
      id,
      projectId: input.projectId,
      harness: input.harness,
      externalSessionId: input.externalSessionId,
      gitBranch: input.gitBranch,
      modelName: input.modelName ?? null,
      summary: null,
      startedAt: now,
      endedAt: null,
    };
  }

  endSession(sessionId: string, summary?: string): void {
    const now = new Date().toISOString();
    this.db
      .query(
        `UPDATE sessions SET ended_at = ?1, summary = COALESCE(?2, summary) WHERE id = ?3`
      )
      .run(now, summary ? redactText(summary) : null, sessionId);
  }

  enqueueRawEvent(input: {
    sessionId: string;
    projectId: string;
    harness: HarnessName;
    gitBranch: string;
    event: CanonicalEvent;
  }): number {
    const redactedEvent = redactObject(input.event);
    const now = redactedEvent.timestamp || new Date().toISOString();
    const res = this.db
      .query(
        `INSERT INTO raw_events (session_id, project_id, harness, git_branch, event_type, canonical_tool, payload_json, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'pending', ?8)`
      )
      .run(
        input.sessionId,
        input.projectId,
        input.harness,
        input.gitBranch,
        redactedEvent.eventType,
        redactedEvent.canonicalTool ?? null,
        JSON.stringify(redactedEvent),
        now
      );

    return Number(res.lastInsertRowid);
  }

  getPendingRawEvents(limit = 100, sessionId?: string): RawEventRecord[] {
    const sql = sessionId
      ? `SELECT id, session_id, project_id, harness, git_branch, event_type, canonical_tool, payload_json, status, created_at
         FROM raw_events WHERE status = 'pending' AND session_id = ?1 ORDER BY id ASC LIMIT ?2`
      : `SELECT id, session_id, project_id, harness, git_branch, event_type, canonical_tool, payload_json, status, created_at
         FROM raw_events WHERE status = 'pending' ORDER BY id ASC LIMIT ?1`;

    const rows = (sessionId
      ? this.db.query(sql).all(sessionId, limit)
      : this.db.query(sql).all(limit)) as Array<{
      id: number;
      session_id: string;
      project_id: string;
      harness: HarnessName;
      git_branch: string;
      event_type: CanonicalEvent["eventType"];
      canonical_tool: CanonicalEvent["canonicalTool"] | null;
      payload_json: string;
      status: "pending" | "processed" | "skipped";
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      sessionId: r.session_id,
      projectId: r.project_id,
      harness: r.harness,
      gitBranch: r.git_branch,
      eventType: r.event_type,
      canonicalTool: r.canonical_tool,
      payload: JSON.parse(r.payload_json) as CanonicalEvent,
      status: r.status,
      createdAt: r.created_at,
    }));
  }

  markRawEventsStatus(ids: number[], status: "processed" | "skipped"): void {
    if (ids.length === 0) return;
    const placeholders = ids.map(() => "?").join(",");
    this.db.query(`UPDATE raw_events SET status = ? WHERE id IN (${placeholders})`).run(status, ...ids);
  }

  pruneOldRawEvents(maxAgeDays: number): number {
    const cutoff = new Date(Date.now() - maxAgeDays * 86_400_000).toISOString();
    const res = this.db
      .query(`DELETE FROM raw_events WHERE status != 'pending' AND created_at < ?1`)
      .run(cutoff);
    return res.changes;
  }

  createObservation(input: CreateObservationInput): ObservationRecord {
    const title = redactText(input.title).trim();
    const narrative = redactText(input.narrative).trim();
    const facts = (input.facts ?? []).map((f) => redactText(f).trim()).filter(Boolean);
    const concepts = Array.from(
      new Set((input.concepts ?? []).map((c) => redactText(c).trim().toLowerCase()).filter(Boolean))
    );
    const files = input.files ?? [];
    const tokenCount = estimateTokens([title, narrative, ...facts, ...concepts].join("\n"));
    const now = input.createdAt && !Number.isNaN(Date.parse(input.createdAt))
      ? new Date(input.createdAt).toISOString()
      : new Date().toISOString();

    const insertTx = this.db.transaction(() => {
      const res = this.db
        .query(
          `INSERT INTO observations
             (project_id, session_id, harness, git_branch, type, title, narrative, facts_json, concepts_json, token_count, created_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)`
        )
        .run(
          input.projectId,
          input.sessionId ?? null,
          input.harness,
          input.gitBranch,
          input.type,
          title,
          narrative,
          JSON.stringify(facts),
          JSON.stringify(concepts),
          tokenCount,
          now
        );

      const obsId = Number(res.lastInsertRowid);

      const fileStmt = this.db.query(
        `INSERT INTO observation_files (observation_id, file_path, action) VALUES (?1, ?2, ?3)`
      );
      for (const f of files) {
        fileStmt.run(obsId, f.filePath, f.action);
      }

      this.db
        .query(
          `INSERT INTO observations_fts (rowid, title, narrative, facts_text, concepts_text, files_text)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6)`
        )
        .run(
          obsId,
          title,
          narrative,
          facts.join("\n"),
          concepts.join(" "),
          files.map((f) => f.filePath).join(" ")
        );

      // Compute & persist deterministic local semantic vector immediately for hybrid RRF search
      const embedText = [title, narrative, facts.join(" "), concepts.join(" "), files.map((f) => f.filePath).join(" ")].join("\n");
      const vec = computeLocalEmbedding(embedText);
      this.db
        .query(
          `INSERT OR REPLACE INTO observation_embeddings (observation_id, provider, dims, vector)
           VALUES (?1, ?2, ?3, ?4)`
        )
        .run(obsId, "local-hash", vec.length, float32ToBuffer(vec));

      return obsId;
    });

    const id = insertTx();
    return {
      id,
      projectId: input.projectId,
      sessionId: input.sessionId ?? null,
      harness: input.harness,
      gitBranch: input.gitBranch,
      type: input.type,
      title,
      narrative,
      facts,
      concepts,
      files,
      tokenCount,
      createdAt: now,
    };
  }

  private fetchFilesForObservations(ids: number[]): Map<number, ObservationFile[]> {
    const map = new Map<number, ObservationFile[]>();
    if (ids.length === 0) return map;
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db
      .query(
        `SELECT observation_id, file_path, action FROM observation_files WHERE observation_id IN (${placeholders})`
      )
      .all(...ids) as Array<{ observation_id: number; file_path: string; action: ObservationFile["action"] }>;

    for (const row of rows) {
      const list = map.get(row.observation_id) ?? [];
      list.push({ filePath: row.file_path, action: row.action });
      map.set(row.observation_id, list);
    }
    return map;
  }

  getObservationsByIds(ids: number[]): ObservationRecord[] {
    if (ids.length === 0) return [];
    const placeholders = ids.map(() => "?").join(",");
    const rows = this.db
      .query(
        `SELECT id, project_id, session_id, harness, git_branch, type, title, narrative, facts_json, concepts_json, token_count, created_at
         FROM observations WHERE id IN (${placeholders}) ORDER BY created_at DESC, id DESC`
      )
      .all(...ids) as Array<{
      id: number;
      project_id: string;
      session_id: string | null;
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

    const filesMap = this.fetchFilesForObservations(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      sessionId: r.session_id,
      harness: r.harness,
      gitBranch: r.git_branch,
      type: r.type,
      title: r.title,
      narrative: r.narrative,
      facts: JSON.parse(r.facts_json) as string[],
      concepts: JSON.parse(r.concepts_json) as string[],
      files: filesMap.get(r.id) ?? [],
      tokenCount: r.token_count,
      createdAt: r.created_at,
    }));
  }

  upsertObservationEmbedding(observationId: number, provider: string, vector: Float32Array): void {
    if (vector.length === 0) return;
    this.db
      .query(
        `INSERT OR REPLACE INTO observation_embeddings (observation_id, provider, dims, vector)
         VALUES (?1, ?2, ?3, ?4)`
      )
      .run(observationId, provider, vector.length, float32ToBuffer(vector));
  }

  deleteObservation(id: number): boolean {
    const existing = this.db
      .query("SELECT id, title, narrative, facts_json, concepts_json FROM observations WHERE id = ?1")
      .get(id) as {
      id: number;
      title: string;
      narrative: string;
      facts_json: string;
      concepts_json: string;
    } | null;

    if (!existing) return false;

    const files = this.fetchFilesForObservations([id]).get(id) ?? [];
    const tx = this.db.transaction(() => {
      // Contentless FTS5 delete command
      this.db
        .query(
          `INSERT INTO observations_fts (observations_fts, rowid, title, narrative, facts_text, concepts_text, files_text)
           VALUES ('delete', ?1, ?2, ?3, ?4, ?5, ?6)`
        )
        .run(
          id,
          existing.title,
          existing.narrative,
          (JSON.parse(existing.facts_json) as string[]).join("\n"),
          (JSON.parse(existing.concepts_json) as string[]).join(" "),
          files.map((f) => f.filePath).join(" ")
        );
      this.db.query("DELETE FROM observations WHERE id = ?1").run(id);
    });
    tx();
    return true;
  }

  annotateStaleness(rows: ObservationIndexRow[], rootPath?: string): ObservationIndexRow[] {
    if (!rootPath || rows.length === 0) return rows;
    return rows.map((row) => {
      if (!row.files || row.files.length === 0) return row;
      const obsMs = Date.parse(row.createdAt);
      if (!Number.isFinite(obsMs)) return row;
      const staleFiles: string[] = [];
      for (const rel of row.files) {
        const full = isAbsolute(rel) ? rel : join(rootPath, rel);
        try {
          if (existsSync(full)) {
            const st = statSync(full);
            if (st.mtimeMs - obsMs > 15_000) {
              staleFiles.push(rel);
            }
          }
        } catch {
          // ignore unreadable paths
        }
      }
      if (staleFiles.length === 0) return row;
      return { ...row, stale: true, staleFiles };
    });
  }

  searchObservations(filter: SearchFilter = {}): ObservationIndexRow[] {
    const limit = Math.min(Math.max(filter.limit ?? 15, 1), 100);
    const conditions: string[] = [];
    const params: unknown[] = [];

    const addCond = (clause: string, val: unknown) => {
      params.push(val);
      conditions.push(clause);
    };

    if (filter.projectId) addCond("o.project_id = ?", filter.projectId);
    if (filter.harness) addCond("o.harness = ?", filter.harness);
    if (filter.type) addCond("o.type = ?", filter.type);
    if (filter.since) addCond("o.created_at >= ?", filter.since);
    if (filter.file) {
      addCond(
        "EXISTS (SELECT 1 FROM observation_files f WHERE f.observation_id = o.id AND f.file_path LIKE ?)",
        `%${filter.file}%`
      );
    }

    type BaseRow = {
      id: number;
      project_id: string;
      harness: HarnessName;
      git_branch: string;
      type: ObservationType;
      title: string;
      token_count: number;
      created_at: string;
    };

    const rawQuery = filter.query?.trim() || "";
    if (!rawQuery) {
      if (filter.gitBranch) addCond("o.git_branch = ?", filter.gitBranch);
      const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
      const rows = this.db
        .query(
          `SELECT o.id, o.project_id, o.harness, o.git_branch, o.type, o.title, o.token_count, o.created_at
           FROM observations o
           ${whereClause}
           ORDER BY o.created_at DESC, o.id DESC
           LIMIT ?`
        )
        .all(...params, limit) as BaseRow[];

      const filesMap = this.fetchFilesForObservations(rows.map((r) => r.id));
      return rows.map((r) => ({
        id: r.id,
        projectId: r.project_id,
        harness: r.harness,
        gitBranch: r.git_branch,
        type: r.type,
        title: r.title,
        files: (filesMap.get(r.id) ?? []).map((f) => f.filePath),
        tokenCount: r.token_count,
        createdAt: r.created_at,
        score: 0,
      }));
    }

    // 1. Lexical FTS5 BM25 candidates
    const ftsQuery = sanitizeFtsQuery(rawQuery);
    const ftsRows: BaseRow[] = ftsQuery
      ? (this.db
          .query(
            `SELECT o.id, o.project_id, o.harness, o.git_branch, o.type, o.title, o.token_count, o.created_at
             FROM observations_fts
             JOIN observations o ON o.id = observations_fts.rowid
             WHERE observations_fts MATCH ?
             ${conditions.length > 0 ? `AND ${conditions.join(" AND ")}` : ""}
             ORDER BY bm25(observations_fts, 4.0, 2.0, 1.5, 2.0, 2.5) ASC, o.created_at DESC
             LIMIT ?`
          )
          .all(ftsQuery, ...params, Math.max(limit * 3, 30)) as BaseRow[])
      : [];

    // 2. Vector semantic candidates (cosine similarity over stored embeddings)
    const queryVec = computeLocalEmbedding(rawQuery);
    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(" AND ")}` : "";
    const vecCandidates = this.db
      .query(
        `SELECT o.id, o.project_id, o.harness, o.git_branch, o.type, o.title, o.token_count, o.created_at,
                e.vector
         FROM observations o
         JOIN observation_embeddings e ON e.observation_id = o.id
         ${whereClause}
         ORDER BY o.created_at DESC
         LIMIT 500`
      )
      .all(...params) as Array<BaseRow & { vector: Uint8Array }>;

    const scoredVec = vecCandidates
      .map((row) => ({
        row,
        sim: cosineSimilarity(queryVec, bufferToFloat32(row.vector)),
      }))
      .filter((x) => x.sim >= 0.16)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, Math.max(limit * 3, 30));

    // 3. Reciprocal Rank Fusion (RRF) + branch proximity boost
    const RRF_K = 60;
    const fused = new Map<number, { row: BaseRow; score: number }>();

    ftsRows.forEach((row, idx) => {
      const rrf = 1 / (RRF_K + idx + 1);
      const branchBoost = filter.gitBranch && row.git_branch === filter.gitBranch ? 0.004 : 0;
      fused.set(row.id, { row, score: rrf + branchBoost });
    });

    scoredVec.forEach(({ row, sim }, idx) => {
      const rrf = (1 / (RRF_K + idx + 1)) * (0.7 + 0.5 * sim);
      const branchBoost = filter.gitBranch && row.git_branch === filter.gitBranch ? 0.004 : 0;
      const existing = fused.get(row.id);
      if (existing) {
        existing.score += rrf;
      } else {
        fused.set(row.id, { row, score: rrf + branchBoost });
      }
    });

    const ranked = Array.from(fused.values())
      .sort((a, b) => b.score - a.score || b.row.created_at.localeCompare(a.row.created_at))
      .slice(0, limit);

    const filesMap = this.fetchFilesForObservations(ranked.map((r) => r.row.id));
    return ranked.map(({ row: r, score }) => ({
      id: r.id,
      projectId: r.project_id,
      harness: r.harness,
      gitBranch: r.git_branch,
      type: r.type,
      title: r.title,
      files: (filesMap.get(r.id) ?? []).map((f) => f.filePath),
      tokenCount: r.token_count,
      createdAt: r.created_at,
      score: Number(score.toFixed(6)),
    }));
  }

  getRecentObservations(projectId: string, limit = 8): ObservationIndexRow[] {
    return this.searchObservations({ projectId, limit });
  }

  getTimeline(anchorId: number, depthBefore = 4, depthAfter = 4, projectId?: string): ObservationIndexRow[] {
    const anchor = this.db
      .query("SELECT id, project_id FROM observations WHERE id = ?1")
      .get(anchorId) as { id: number; project_id: string } | null;

    if (!anchor) return [];
    const targetProject = projectId ?? anchor.project_id;

    const beforeRows = this.db
      .query(
        `SELECT id, project_id, harness, git_branch, type, title, token_count, created_at
         FROM observations
         WHERE project_id = ?1 AND id < ?2
         ORDER BY id DESC LIMIT ?3`
      )
      .all(targetProject, anchorId, depthBefore) as Array<{
      id: number;
      project_id: string;
      harness: HarnessName;
      git_branch: string;
      type: ObservationType;
      title: string;
      token_count: number;
      created_at: string;
    }>;

    const anchorRow = this.db
      .query(
        `SELECT id, project_id, harness, git_branch, type, title, token_count, created_at
         FROM observations WHERE id = ?1`
      )
      .get(anchorId) as (typeof beforeRows)[number] | null;

    const afterRows = this.db
      .query(
        `SELECT id, project_id, harness, git_branch, type, title, token_count, created_at
         FROM observations
         WHERE project_id = ?1 AND id > ?2
         ORDER BY id ASC LIMIT ?3`
      )
      .all(targetProject, anchorId, depthAfter) as typeof beforeRows;

    const combined = [...beforeRows.reverse(), ...(anchorRow ? [anchorRow] : []), ...afterRows];
    const filesMap = this.fetchFilesForObservations(combined.map((r) => r.id));

    return combined.map((r) => ({
      id: r.id,
      projectId: r.project_id,
      harness: r.harness,
      gitBranch: r.git_branch,
      type: r.type,
      title: r.title,
      files: (filesMap.get(r.id) ?? []).map((f) => f.filePath),
      tokenCount: r.token_count,
      createdAt: r.created_at,
    }));
  }

  upsertHandoff(input: UpsertHandoffInput): HandoffCard {
    const now = new Date().toISOString();
    const goal = redactText(input.goal).trim();
    const completed = (input.completed ?? []).map((x) => redactText(x).trim()).filter(Boolean).slice(-8);
    const blockers = (input.blockers ?? []).map((x) => redactText(x).trim()).filter(Boolean).slice(-5);
    const decisions = (input.decisions ?? []).map((x) => redactText(x).trim()).filter(Boolean).slice(-6);
    const touchedFiles = Array.from(new Set((input.touchedFiles ?? []).filter(Boolean))).slice(0, 15);

    this.db
      .query(
        `INSERT INTO handoffs
           (project_id, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT(project_id, git_branch) DO UPDATE SET
           last_harness = excluded.last_harness,
           last_session_id = excluded.last_session_id,
           goal = excluded.goal,
           completed_json = excluded.completed_json,
           blockers_json = excluded.blockers_json,
           decisions_json = excluded.decisions_json,
           touched_files_json = excluded.touched_files_json,
           updated_at = excluded.updated_at`
      )
      .run(
        input.projectId,
        input.gitBranch,
        input.lastHarness,
        input.lastSessionId ?? null,
        goal,
        JSON.stringify(completed),
        JSON.stringify(blockers),
        JSON.stringify(decisions),
        JSON.stringify(touchedFiles),
        now
      );

    return {
      projectId: input.projectId,
      gitBranch: input.gitBranch,
      lastHarness: input.lastHarness,
      lastSessionId: input.lastSessionId ?? null,
      goal,
      completed,
      blockers,
      decisions,
      touchedFiles,
      updatedAt: now,
    };
  }

  getHandoff(projectId: string, gitBranch?: string): HandoffCard | null {
    const row = (gitBranch
      ? this.db
          .query(
            `SELECT project_id, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at
             FROM handoffs WHERE project_id = ?1 AND git_branch = ?2`
          )
          .get(projectId, gitBranch)
      : this.db
          .query(
            `SELECT project_id, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at
             FROM handoffs WHERE project_id = ?1 ORDER BY updated_at DESC LIMIT 1`
          )
          .get(projectId)) as {
      project_id: string;
      git_branch: string;
      last_harness: HarnessName;
      last_session_id: string | null;
      goal: string;
      completed_json: string;
      blockers_json: string;
      decisions_json: string;
      touched_files_json: string;
      updated_at: string;
    } | null;

    if (!row) return null;
    return {
      projectId: row.project_id,
      gitBranch: row.git_branch,
      lastHarness: row.last_harness,
      lastSessionId: row.last_session_id,
      goal: row.goal,
      completed: JSON.parse(row.completed_json) as string[],
      blockers: JSON.parse(row.blockers_json) as string[],
      decisions: JSON.parse(row.decisions_json) as string[],
      touchedFiles: JSON.parse(row.touched_files_json) as string[],
      updatedAt: row.updated_at,
    };
  }

  listHandoffs(projectId?: string): HandoffCard[] {
    const rows = (projectId
      ? this.db
          .query(
            `SELECT project_id, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at
             FROM handoffs WHERE project_id = ?1 ORDER BY updated_at DESC`
          )
          .all(projectId)
      : this.db
          .query(
            `SELECT project_id, git_branch, last_harness, last_session_id, goal, completed_json, blockers_json, decisions_json, touched_files_json, updated_at
             FROM handoffs ORDER BY updated_at DESC LIMIT 20`
          )
          .all()) as Array<{
      project_id: string;
      git_branch: string;
      last_harness: HarnessName;
      last_session_id: string | null;
      goal: string;
      completed_json: string;
      blockers_json: string;
      decisions_json: string;
      touched_files_json: string;
      updated_at: string;
    }>;

    return rows.map((row) => ({
      projectId: row.project_id,
      gitBranch: row.git_branch,
      lastHarness: row.last_harness,
      lastSessionId: row.last_session_id,
      goal: row.goal,
      completed: JSON.parse(row.completed_json) as string[],
      blockers: JSON.parse(row.blockers_json) as string[],
      decisions: JSON.parse(row.decisions_json) as string[],
      touchedFiles: JSON.parse(row.touched_files_json) as string[],
      updatedAt: row.updated_at,
    }));
  }

  getTranscriptOffset(transcriptPath: string): number {
    const row = this.db
      .query("SELECT value FROM kv_meta WHERE key = ?1")
      .get(`transcript_offset:${transcriptPath}`) as { value: string } | null;
    return row ? Number(row.value) || 0 : 0;
  }

  setTranscriptOffset(transcriptPath: string, offset: number): void {
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO kv_meta (key, value, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(`transcript_offset:${transcriptPath}`, String(offset), now);
  }

  hasSessionContextInjected(sessionId: string): boolean {
    const row = this.db
      .query("SELECT 1 FROM kv_meta WHERE key = ?1")
      .get(`session_ctx:${sessionId}`);
    return Boolean(row);
  }

  markSessionContextInjected(sessionId: string): void {
    const now = new Date().toISOString();
    this.db
      .query(
        `INSERT INTO kv_meta (key, value, updated_at) VALUES (?1, '1', ?2)
         ON CONFLICT(key) DO UPDATE SET value = '1', updated_at = excluded.updated_at`
      )
      .run(`session_ctx:${sessionId}`, now);
  }

  getStats(): StoreStats {
    const count = (table: string, where = "") =>
      (this.db.query(`SELECT COUNT(*) AS c FROM ${table} ${where}`).get() as { c: number }).c;

    const harnessRows = this.db
      .query("SELECT harness, COUNT(*) AS c FROM observations GROUP BY harness")
      .all() as Array<{ harness: string; c: number }>;

    const byHarness: Record<string, number> = {};
    for (const r of harnessRows) byHarness[r.harness] = r.c;

    return {
      projects: count("projects"),
      sessions: count("sessions"),
      observations: count("observations"),
      handoffs: count("handoffs"),
      pendingRawEvents: count("raw_events", "WHERE status = 'pending'"),
      byHarness,
    };
  }

  buildContextBundle(project: ProjectInfo, recentLimit = 8, viewerUrl = "http://127.0.0.1:37888"): ContextBundle {
    const handoff =
      this.getHandoff(project.id, project.gitBranch) ?? this.getHandoff(project.id);
    const recentObservations = this.getRecentObservations(project.id, recentLimit);

    const updateNotice =
      this.dbPath !== ":memory:"
        ? formatUpdateBannerLine(readCachedUpdateStatus(dirname(this.dbPath)))
        : null;

    if (!handoff && recentObservations.length === 0) {
      const baseBanner = `🧠 ai-mem active · ${project.name} (${project.gitBranch}) · 0 observations yet · viewer ${viewerUrl}`;
      return {
        project,
        handoff: null,
        recentObservations: [],
        rendered: "",
        userBanner: updateNotice ? `${baseBanner}\n${updateNotice}` : baseBanner,
        estimatedTokens: 0,
      };
    }

    const lines: string[] = [];
    lines.push(`<ai-mem-context project="${project.name}" branch="${project.gitBranch}">`);

    if (handoff) {
      lines.push(
        `  <handoff updated="${relativeTime(handoff.updatedAt)}" last_harness="${handoff.lastHarness}" branch="${handoff.gitBranch}">`
      );
      if (handoff.goal) lines.push(`    - Active Goal: ${handoff.goal}`);
      if (handoff.completed.length > 0) {
        lines.push(`    - Completed: ${handoff.completed.join("; ")}`);
      }
      if (handoff.blockers.length > 0) {
        lines.push(`    - Open Blockers: ${handoff.blockers.join("; ")}`);
      }
      if (handoff.decisions.length > 0) {
        lines.push(`    - Active Decisions: ${handoff.decisions.join("; ")}`);
      }
      if (handoff.touchedFiles.length > 0) {
        lines.push(`    - Recently Touched Files: ${handoff.touchedFiles.slice(0, 8).join(", ")}`);
      }
      lines.push("  </handoff>");
    }

    if (recentObservations.length > 0) {
      lines.push("  <recent-observations>");
      lines.push("    | ID | When | Harness | Type | Summary |");
      lines.push("    |---|---|---|---|---|");
      for (const obs of recentObservations) {
        const cleanTitle = obs.title.replace(/\|/g, "/");
        lines.push(
          `    | #${obs.id} | ${relativeTime(obs.createdAt)} | ${obs.harness} | ${obs.type} | ${cleanTitle} |`
        );
      }
      lines.push("  </recent-observations>");
    }

    lines.push(
      "  Use MCP tools (`mem_handoff`, `mem_search` -> `mem_timeline` -> `mem_get`, `mem_save`) for deeper details or to pin key decisions."
    );
    lines.push("</ai-mem-context>");

    const rendered = lines.join("\n");
    const estimatedTokens = estimateTokens(rendered);

    // Build rich claude-mem-style user-facing SessionStart banner grouped by Date & File
    const typeIcon = (t: ObservationType): string => {
      switch (t) {
        case "decision":
        case "refactor":
          return "◆";
        case "bugfix":
          return "✓";
        case "gotcha":
          return "⚠";
        case "convention":
          return "★";
        default:
          return "○";
      }
    };
    const shortHarness = (h: HarnessName): string =>
      h === "claude-code" ? "claude" : h === "codex-cli" ? "codex" : h === "pi" ? "pi" : "agy";

    const fmtDate = (iso: string): string => {
      const d = new Date(iso);
      return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    };
    const fmtTime = (iso: string): string => {
      const d = new Date(iso);
      return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    };

    const bannerLines: string[] = [];
    bannerLines.push(
      `🧠 ai-mem · ${project.name} (${project.gitBranch}) · ${recentObservations.length} observations loaded (~${estimatedTokens} tokens)`
    );

    if (recentObservations.length > 0) {
      // Chronological display (oldest -> newest among recent window), grouped by date then file
      const ordered = [...recentObservations].reverse();
      let currentDate = "";
      let currentFile = "";
      for (const obs of ordered) {
        const dateLabel = fmtDate(obs.createdAt);
        if (dateLabel !== currentDate) {
          bannerLines.push("");
          bannerLines.push(dateLabel);
          currentDate = dateLabel;
          currentFile = "";
        }
        const primaryFile = obs.files[0] || "General";
        if (primaryFile !== currentFile) {
          bannerLines.push(primaryFile);
          currentFile = primaryFile;
        }
        bannerLines.push(
          `  #${obs.id}  ${fmtTime(obs.createdAt).padStart(8)}  ${typeIcon(obs.type)} [${shortHarness(obs.harness)}]  ${obs.title}`
        );
      }
    }

    if (handoff) {
      bannerLines.push("");
      bannerLines.push(
        `Handoff (${handoff.lastHarness} · ${relativeTime(handoff.updatedAt)} · ${handoff.gitBranch}):`
      );
      if (handoff.goal) bannerLines.push(`  Goal: ${handoff.goal}`);
      if (handoff.completed.length > 0) {
        bannerLines.push(`  Completed: ${handoff.completed.join("; ")}`);
      }
      if (handoff.blockers.length > 0) {
        bannerLines.push(`  Blockers: ${handoff.blockers.join("; ")}`);
      }
      if (handoff.decisions.length > 0) {
        bannerLines.push(`  Decisions: ${handoff.decisions.join("; ")}`);
      }
    }

    bannerLines.push("");
    bannerLines.push(
      `View Observations Live @ ${viewerUrl} · MCP: mem_handoff, mem_search, mem_timeline, mem_get, mem_save`
    );
    if (updateNotice) {
      bannerLines.push(updateNotice);
    }

    return {
      project,
      handoff,
      recentObservations,
      rendered,
      userBanner: bannerLines.join("\n"),
      estimatedTokens,
    };
  }
}
