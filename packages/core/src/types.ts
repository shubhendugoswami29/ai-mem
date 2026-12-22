export type HarnessName = "claude-code" | "codex-cli" | "antigravity" | "pi";

export type CanonicalEventType =
  | "session.start"
  | "turn.start"
  | "tool.observed"
  | "turn.stop"
  | "session.end";

export type CanonicalToolVerb =
  | "file.read"
  | "file.write"
  | "shell.exec"
  | "search.code"
  | "mcp.call"
  | "git.op"
  | "other";

export type ObservationType =
  | "decision"
  | "bugfix"
  | "discovery"
  | "refactor"
  | "convention"
  | "gotcha"
  | "handoff"
  | "note";

export type FileAction = "read" | "modified" | "created" | "deleted";

export interface CanonicalEvent {
  eventType: CanonicalEventType;
  harness: HarnessName;
  externalSessionId: string;
  cwd: string;
  modelName?: string;
  timestamp: string;
  prompt?: string;
  rawToolName?: string;
  canonicalTool?: CanonicalToolVerb;
  toolCallId?: string;
  toolArgs?: Record<string, unknown>;
  toolResult?: string;
  toolError?: string;
  files?: Array<{ path: string; action: FileAction }>;
  transcriptPath?: string;
  stepIdx?: number;
  terminationReason?: string;
  metadata?: Record<string, unknown>;
}

export interface ProjectInfo {
  id: string;
  name: string;
  rootPath: string;
  gitRemote: string | null;
  gitBranch: string;
  gitDirtyFiles: string[];
}

export interface ProjectRecord {
  id: string;
  name: string;
  rootPath: string;
  gitRemote: string | null;
  createdAt: string;
}

/** A project plus totals over everything stored for it, however old. */
export interface ProjectSummary extends ProjectRecord {
  observationCount: number;
  handoffCount: number;
  latestObservationAt: string | null;
  latestObservationTitle: string | null;
  harnesses: HarnessName[];
  branches: string[];
}

export interface SessionRecord {
  id: string;
  projectId: string;
  harness: HarnessName;
  externalSessionId: string;
  gitBranch: string;
  modelName: string | null;
  summary: string | null;
  startedAt: string;
  endedAt: string | null;
}

export interface RawEventRecord {
  id: number;
  sessionId: string;
  projectId: string;
  harness: HarnessName;
  gitBranch: string;
  eventType: CanonicalEventType;
  canonicalTool: CanonicalToolVerb | null;
  payload: CanonicalEvent;
  status: "pending" | "processed" | "skipped";
  createdAt: string;
}

export interface ObservationFile {
  filePath: string;
  action: FileAction;
}

export interface ObservationRecord {
  id: number;
  projectId: string;
  sessionId: string | null;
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
}

export interface ObservationIndexRow {
  id: number;
  projectId: string;
  harness: HarnessName;
  gitBranch: string;
  type: ObservationType;
  title: string;
  files: string[];
  tokenCount: number;
  createdAt: string;
  score?: number;
  stale?: boolean;
  staleFiles?: string[];
}

export interface HandoffCard {
  projectId: string;
  gitBranch: string;
  lastHarness: HarnessName;
  lastSessionId: string | null;
  goal: string;
  completed: string[];
  blockers: string[];
  decisions: string[];
  touchedFiles: string[];
  updatedAt: string;
}

export interface SearchFilter {
  query?: string;
  projectId?: string;
  gitBranch?: string;
  harness?: HarnessName;
  type?: ObservationType;
  file?: string;
  since?: string;
  limit?: number;
}

export type ObserverProviderName =
  | "auto"
  | "cli"
  | "gemini"
  | "openai"
  | "anthropic"
  | "ollama"
  | "heuristic";

export interface AiMemConfig {
  homeDir: string;
  dbPath: string;
  socketPath: string;
  inboxDir: string;
  pidPath: string;
  httpHost: string;
  httpPort: number;
  observer: {
    provider: ObserverProviderName;
    model?: string;
    cliModels?: Partial<Record<HarnessName, string>>;
    ollamaUrl: string;
    batchWindowMs: number;
    maxRawRetentionDays: number;
  };
  embeddings: {
    provider: "local-hash" | "ollama" | "openai" | "gemini" | "none";
    model?: string;
  };
  handoff: {
    maxTokens: number;
    includeGitStatus: boolean;
    recentObservationsLimit: number;
  };
  /** Memory the daemon imports by itself on start. */
  autoImport: {
    claudeMem: boolean;
    claudeCode: boolean;
  };
}

export interface ContextBundle {
  project: ProjectInfo;
  handoff: HandoffCard | null;
  recentObservations: ObservationIndexRow[];
  rendered: string;
  userBanner: string;
  estimatedTokens: number;
}
