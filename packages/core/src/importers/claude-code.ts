import { createHash } from "node:crypto";
import {
  closeSync,
  existsSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative } from "node:path";
import { computeProjectId, resolveProjectInfo } from "../project.ts";
import { isIgnoredPath, redactText } from "../redactor.ts";
import type { MemoryStore } from "../store.ts";
import type { ObservationType, ProjectInfo } from "../types.ts";
import { drain, drainAsync } from "./steps.ts";

/** Tags Claude's private per-project notes. Exports leave these out. */
export const CLAUDE_AUTO_MEMORY_CONCEPT = "claude-auto-memory";
/** Tags imported CLAUDE.md instruction files. */
export const CLAUDE_MD_CONCEPT = "claude-md";

export interface ImportClaudeCodeResult {
  sourceDir: string;
  found: boolean;
  imported: number;
  updated: number;
  unchanged: number;
  projectsDiscovered: number;
}

type ProjectTarget = Pick<ProjectInfo, "id" | "name" | "rootPath" | "gitRemote" | "gitBranch">;

interface MemoryDoc {
  title: string;
  body: string;
  type: ObservationType;
}

interface ImportState {
  hash: string;
  observationId: number | null;
}

export function defaultClaudeDir(): string {
  return process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude");
}

/**
 * Imports Claude Code's own memory: `projects/<dir>/memory/*.md`, each known repo's CLAUDE.md,
 * and the global CLAUDE.md. Safe to re-run: unchanged files are skipped, edited files replace
 * their earlier import, and memories deleted from ai-mem stay deleted until the file changes.
 */
export function importClaudeCodeMemory(
  store: MemoryStore,
  claudeDir = defaultClaudeDir()
): ImportClaudeCodeResult {
  return drain(claudeCodeSteps(store, claudeDir));
}

/** Same import, but yields to the event loop so the daemon keeps serving requests. */
export function importClaudeCodeMemoryAsync(
  store: MemoryStore,
  claudeDir = defaultClaudeDir(),
  signal?: AbortSignal
): Promise<ImportClaudeCodeResult> {
  return drainAsync(claudeCodeSteps(store, claudeDir), signal);
}

function* claudeCodeSteps(
  store: MemoryStore,
  claudeDir: string
): Generator<void, ImportClaudeCodeResult> {
  const result: ImportClaudeCodeResult = {
    sourceDir: claudeDir,
    found: existsSync(claudeDir),
    imported: 0,
    updated: 0,
    unchanged: 0,
    projectsDiscovered: 0,
  };
  if (!result.found) return result;

  const seenFiles = new Set<string>();
  const projectIds = new Set<string>();

  const importFile = (
    path: string,
    root: string,
    parse: (raw: string) => MemoryDoc | null,
    concept: string,
    resolveTarget: () => ProjectTarget
  ) => {
    let realPath: string;
    let raw: string;
    let modifiedAt: string;
    try {
      realPath = realpathSync(path);
      if (seenFiles.has(realPath)) return;
      seenFiles.add(realPath);
      if (isIgnoredPath(path, root)) return;
      raw = readFileSync(realPath, "utf8");
      modifiedAt = statSync(realPath).mtime.toISOString();
    } catch {
      return; // missing or unreadable
    }

    const doc = parse(raw);
    if (!doc) return;

    const key = `claude_code_file:${realPath}`;
    const hash = createHash("sha256").update(raw).digest("hex");
    if (readState(store, key)?.hash === hash) {
      result.unchanged++;
      return;
    }

    // Only new or edited files get this far, so repeat scans don't spawn git
    const target = resolveTarget();
    projectIds.add(target.id);

    store.db
      .transaction(() => {
        const previous = readState(store, key);
        if (previous?.hash === hash) {
          result.unchanged++;
          return;
        }
        store.upsertProject(target);

        // Worktrees and clones carry identical copies of the same CLAUDE.md
        const duplicate = store.db
          .query(
            `SELECT id FROM observations
             WHERE project_id = ?1 AND title = ?2 AND narrative = ?3 AND concepts_json LIKE ?4
             LIMIT 1`
          )
          .get(
            target.id,
            redactText(doc.title).trim(),
            redactText(doc.body).trim(),
            `%"${concept}"%`
          ) as { id: number } | null;

        if (previous?.observationId && previous.observationId !== duplicate?.id) {
          store.deleteObservation(previous.observationId);
        }
        const observationId =
          duplicate?.id ??
          store.createObservation({
            projectId: target.id,
            harness: "claude-code",
            gitBranch: target.gitBranch,
            type: doc.type,
            title: doc.title,
            narrative: doc.body,
            concepts: [concept],
            files:
              concept === CLAUDE_MD_CONCEPT
                ? [{ filePath: relative(root, path), action: "read" }]
                : [],
            createdAt: modifiedAt,
          }).id;

        writeState(store, key, { hash, observationId });
        if (previous) result.updated++;
        else if (duplicate) result.unchanged++;
        else result.imported++;
      })
      .immediate();
  };

  importFile(
    join(claudeDir, "CLAUDE.md"),
    claudeDir,
    (raw) => parseClaudeMd(raw, "Global CLAUDE.md instructions"),
    CLAUDE_MD_CONCEPT,
    () => ({
      id: computeProjectId(null, claudeDir),
      name: "Claude Code (global)",
      rootPath: claudeDir,
      gitRemote: null,
      gitBranch: "default",
    })
  );
  yield;

  const projectsDir = join(claudeDir, "projects");
  for (const dirName of listDirs(projectsDir)) {
    const projectDir = join(projectsDir, dirName);
    const cwd = resolveProjectCwd(projectDir, dirName);
    const root = cwd ? findRepoRoot(cwd) : projectDir;

    const resolveTarget = (): ProjectTarget =>
      cwd && existsSync(cwd)
        ? resolveProjectInfo(cwd, false)
        : {
            // The repo was moved or deleted, but its memories are still worth showing
            id: computeProjectId(null, root),
            name: cwd ? basename(cwd) : dirName.replace(/^-+/, ""),
            rootPath: root,
            gitRemote: null,
            gitBranch: "default",
          };

    for (const path of listMarkdown(join(projectDir, "memory"))) {
      importFile(
        path,
        root,
        (raw) => parseMemoryFile(raw, path),
        CLAUDE_AUTO_MEMORY_CONCEPT,
        resolveTarget
      );
      yield;
    }

    if (cwd) {
      // CLAUDE.local.md is deliberately skipped: it is personal and git-ignored by convention
      for (const rel of ["CLAUDE.md", join(".claude", "CLAUDE.md")]) {
        importFile(
          join(root, rel),
          root,
          (raw) => parseClaudeMd(raw, `${rel} project instructions`),
          CLAUDE_MD_CONCEPT,
          resolveTarget
        );
      }
    }
    yield;
  }

  result.projectsDiscovered = projectIds.size;
  return result;
}

function readState(store: MemoryStore, key: string): ImportState | null {
  const row = store.db.query("SELECT value FROM kv_meta WHERE key = ?1").get(key) as {
    value: string;
  } | null;
  return row ? (JSON.parse(row.value) as ImportState) : null;
}

function writeState(store: MemoryStore, key: string, state: ImportState): void {
  store.db
    .query("INSERT OR REPLACE INTO kv_meta (key, value, updated_at) VALUES (?1, ?2, ?3)")
    .run(key, JSON.stringify(state), new Date().toISOString());
}

function listDirs(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

function listMarkdown(dir: string): string[] {
  try {
    return readdirSync(dir, { withFileTypes: true, recursive: true })
      .filter((e) => e.isFile() && e.name.endsWith(".md"))
      .map((e) => join(e.parentPath, e.name))
      .sort();
  } catch {
    return [];
  }
}

function truncateTitle(text: string): string {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length > 160 ? `${line.slice(0, 157)}...` : line;
}

function parseClaudeMd(raw: string, title: string): MemoryDoc | null {
  // `ai-mem install` writes its own rules into this file; those aren't the user's memory
  const body = raw.replace(/<!-- ai-mem:start -->[\s\S]*?<!-- ai-mem:end -->/g, "").trim();
  return body ? { title, body, type: "convention" } : null;
}

function parseMemoryFile(raw: string, path: string): MemoryDoc | null {
  const match = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const frontmatter = match?.[1] ?? "";
  const body = (match ? raw.slice(match[0].length) : raw).trim();
  if (!body) return null;

  // An index that only links to the other memory files would duplicate them
  const isIndex =
    basename(path) === "MEMORY.md" &&
    body.split("\n").every((l) => /^\s*(#.*|[-*]\s*\[[^\]]*\]\([^)]*\.md\).*)?$/.test(l));
  if (isIndex) return null;

  const field = (name: string) =>
    frontmatter
      .match(new RegExp(`^\\s*${name}:[ \\t]*(.+)$`, "m"))?.[1]
      ?.trim()
      .replace(/^(["'])(.*)\1$/, "$2");

  const heading = body.match(/^#+\s+(.+)$/m)?.[1];
  const title = field("description") || heading || field("name") || basename(path, ".md");
  const kind = field("type");
  return {
    title: truncateTitle(title),
    body,
    type: kind === "feedback" ? "convention" : kind === "reference" ? "discovery" : "note",
  };
}

/** Claude Code names project folders by replacing every non-alphanumeric character with "-". */
function encodePath(path: string): string {
  return path.replace(/[^A-Za-z0-9]/g, "-");
}

/** Recovers the working directory behind an encoded folder name, which is ambiguous by itself. */
function resolveProjectCwd(projectDir: string, dirName: string): string | null {
  let transcripts: string[] = [];
  try {
    transcripts = readdirSync(projectDir).filter((f) => f.endsWith(".jsonl"));
  } catch {
    // fall through to the filesystem search
  }
  for (const file of transcripts.slice(0, 20)) {
    for (const cwd of readTranscriptCwds(join(projectDir, file))) {
      const encoded = encodePath(cwd);
      // Very long paths are cut short and given a hash suffix
      if (encoded === dirName || (encoded.length > 200 && dirName.startsWith(encoded.slice(0, 200)))) {
        return cwd;
      }
    }
  }
  return dirName.startsWith("-") ? findEncodedPath("/", dirName) : null;
}

function readTranscriptCwds(path: string): string[] {
  try {
    const fd = openSync(path, "r");
    try {
      const buffer = Buffer.alloc(64 * 1024);
      const length = readSync(fd, buffer, 0, buffer.length, 0);
      const matches = buffer.toString("utf8", 0, length).matchAll(/"cwd":("(?:[^"\\]|\\.)*")/g);
      return Array.from(new Set(Array.from(matches, (m) => JSON.parse(m[1]!) as string)));
    } finally {
      closeSync(fd);
    }
  } catch {
    return [];
  }
}

function findEncodedPath(parent: string, remaining: string): string | null {
  for (const name of listDirs(parent)) {
    const encoded = `-${encodePath(name)}`;
    if (remaining === encoded) return join(parent, name);
    if (remaining.startsWith(`${encoded}-`)) {
      const found = findEncodedPath(join(parent, name), remaining.slice(encoded.length));
      if (found) return found;
    }
  }
  return null;
}

function findRepoRoot(cwd: string): string {
  for (let dir = cwd; ; dir = dirname(dir)) {
    if (existsSync(join(dir, ".git"))) return dir;
    if (dir === dirname(dir)) return cwd;
  }
}
