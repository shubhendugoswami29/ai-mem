import {
  resolveProjectInfo,
  toRepoRelativePath,
  type HarnessName,
  type MemoryStore,
  type ObservationType,
} from "@ai-mem/core";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export const AI_MEM_TOOLS: McpToolDefinition[] = [
  {
    name: "mem_handoff",
    description:
      "Layer 0 (Live Handoff): Retrieve the active working-state handoff card for the current project and git branch, showing what the previous harness (Claude Code, Codex CLI, Antigravity, or Pi) was just doing, completed milestones, open blockers, active decisions, and touched files.",
    inputSchema: {
      type: "object",
      properties: {
        cwd: { type: "string", description: "Workspace directory path (defaults to current working directory)." },
        branch: { type: "string", description: "Optional git branch override." },
      },
      additionalProperties: true,
    },
  },
  {
    name: "mem_search",
    description:
      "Layer 1 (Compact Index): Search shared cross-harness memory (Claude Code, Codex CLI, Antigravity, Pi) and return lightweight index rows (~50-80 tokens each) with observation IDs. Always start here before calling mem_timeline or mem_get.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords, symbols, error strings, or concepts to search." },
        cwd: { type: "string", description: "Workspace path to scope search to the current project." },
        all_projects: { type: "boolean", description: "If true, search across all projects instead of current project." },
        branch: { type: "string", description: "Optional git branch filter/boost." },
        harness: {
          type: "string",
          enum: ["claude-code", "codex-cli", "antigravity", "pi"],
          description: "Optional filter by source harness.",
        },
        type: {
          type: "string",
          enum: ["decision", "bugfix", "discovery", "refactor", "convention", "gotcha", "handoff", "note"],
          description: "Optional observation type filter.",
        },
        file: { type: "string", description: "Optional repo-relative file path substring filter." },
        since: { type: "string", description: "Optional ISO-8601 timestamp lower bound." },
        limit: { type: "number", description: "Max index rows to return (default 12, max 50)." },
      },
      additionalProperties: true,
    },
  },
  {
    name: "mem_timeline",
    description:
      "Layer 2 (Chronological Context): Retrieve surrounding observations before and after a specific anchor observation ID across all harnesses to understand what else happened around that change.",
    inputSchema: {
      type: "object",
      properties: {
        anchor: { type: "number", description: "Observation ID from mem_search to anchor the timeline around." },
        depth_before: { type: "number", description: "Number of observations before anchor (default 4)." },
        depth_after: { type: "number", description: "Number of observations after anchor (default 4)." },
      },
      required: ["anchor"],
      additionalProperties: true,
    },
  },
  {
    name: "mem_get",
    description:
      "Layer 3 (Full Details): Fetch complete structured narratives, atomic facts, concepts, and file lists for specific observation IDs selected from mem_search or mem_timeline.",
    inputSchema: {
      type: "object",
      properties: {
        ids: {
          type: "array",
          items: { type: "number" },
          description: "List of observation IDs to fetch in full.",
        },
      },
      required: ["ids"],
      additionalProperties: true,
    },
  },
  {
    name: "mem_save",
    description:
      "Explicit Write: Pin an important architectural decision, bugfix root cause, gotcha, convention, or handoff note into shared cross-harness memory so other CLIs (Claude Code, Codex CLI, Antigravity, Pi) immediately inherit it.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Concise 8-15 word title." },
        narrative: { type: "string", description: "Detailed explanation: context, decision/fix, rationale, and outcome." },
        type: {
          type: "string",
          enum: ["decision", "bugfix", "discovery", "refactor", "convention", "gotcha", "handoff", "note"],
          description: "Observation category (default: note).",
        },
        facts: {
          type: "array",
          items: { type: "string" },
          description: "Optional atomic bullet facts.",
        },
        concepts: {
          type: "array",
          items: { type: "string" },
          description: "Optional lowercase keyword tags.",
        },
        files: {
          type: "array",
          items: { type: "string" },
          description: "Optional file paths relevant to this memory.",
        },
        goal: {
          type: "string",
          description: "Optional active goal update for the Live Handoff Card.",
        },
        blockers: {
          type: "array",
          items: { type: "string" },
          description: "Optional active blockers to store on the Live Handoff Card.",
        },
        cwd: { type: "string", description: "Workspace directory path." },
        harness: {
          type: "string",
          enum: ["claude-code", "codex-cli", "antigravity", "pi"],
          description: "Source harness tag (auto-detected from AI_MEM_HARNESS env var if omitted).",
        },
      },
      required: ["title", "narrative"],
      additionalProperties: true,
    },
  },
];

function detectDefaultHarness(): HarnessName {
  const env = (process.env.AI_MEM_HARNESS || "").toLowerCase();
  if (env === "claude-code" || env === "claude") return "claude-code";
  if (env === "codex-cli" || env === "codex") return "codex-cli";
  if (env === "pi" || env === "pi-coding-agent") return "pi";
  return "antigravity";
}

export function executeMcpTool(
  store: MemoryStore,
  toolName: string,
  args: Record<string, unknown> = {}
): { content: Array<{ type: "text"; text: string }>; isError?: boolean } {
  try {
    if (toolName === "mem_handoff") {
      const cwd = typeof args.cwd === "string" ? args.cwd : process.cwd();
      const project = resolveProjectInfo(cwd, true);
      store.upsertProject(project);
      const branch = typeof args.branch === "string" ? args.branch : project.gitBranch;
      const handoff = store.getHandoff(project.id, branch) ?? store.getHandoff(project.id);

      if (!handoff) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  project: project.name,
                  branch,
                  handoff: null,
                  message: "No active handoff recorded yet for this project.",
                },
                null,
                2
              ),
            },
          ],
        };
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                project: project.name,
                currentBranch: project.gitBranch,
                gitDirtyFiles: project.gitDirtyFiles,
                handoff,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (toolName === "mem_search") {
      const allProjects = Boolean(args.all_projects);
      const cwd = typeof args.cwd === "string" ? args.cwd : process.cwd();
      const project = allProjects ? null : resolveProjectInfo(cwd, false);

      const rawRows = store.searchObservations({
        query: typeof args.query === "string" ? args.query : undefined,
        projectId: project?.id,
        gitBranch: typeof args.branch === "string" ? args.branch : project?.gitBranch,
        harness: typeof args.harness === "string" ? (args.harness as HarnessName) : undefined,
        type: typeof args.type === "string" ? (args.type as ObservationType) : undefined,
        file: typeof args.file === "string" ? args.file : undefined,
        since: typeof args.since === "string" ? args.since : undefined,
        limit: typeof args.limit === "number" ? Math.min(args.limit, 50) : 12,
      });
      const rows = store.annotateStaleness(rawRows, project?.rootPath);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                count: rows.length,
                hint: "Use mem_timeline(anchor=<id>) for surrounding context or mem_get(ids=[...]) for full payloads.",
                results: rows.map((r) => ({
                  id: r.id,
                  when: r.createdAt,
                  harness: r.harness,
                  branch: r.gitBranch,
                  type: r.type,
                  title: r.title,
                  files: r.files.slice(0, 5),
                  tokens: r.tokenCount,
                  ...(r.stale ? { stale: true, staleFiles: r.staleFiles } : {}),
                })),
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (toolName === "mem_timeline") {
      const anchor = Number(args.anchor);
      if (!Number.isFinite(anchor)) {
        return {
          isError: true,
          content: [{ type: "text", text: "Parameter `anchor` must be a valid numeric observation ID." }],
        };
      }
      const before = typeof args.depth_before === "number" ? args.depth_before : 4;
      const after = typeof args.depth_after === "number" ? args.depth_after : 4;
      const timeline = store.getTimeline(anchor, before, after);

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                anchor,
                count: timeline.length,
                timeline: timeline.map((r) => ({
                  id: r.id,
                  isAnchor: r.id === anchor,
                  when: r.createdAt,
                  harness: r.harness,
                  branch: r.gitBranch,
                  type: r.type,
                  title: r.title,
                  files: r.files.slice(0, 5),
                })),
              },
              null,
              2
            ),
          },
        ],
      };
    }

    if (toolName === "mem_get") {
      const rawIds = Array.isArray(args.ids) ? args.ids : [];
      const ids = rawIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0);
      if (ids.length === 0) {
        return {
          isError: true,
          content: [{ type: "text", text: "Parameter `ids` must be a non-empty array of numeric observation IDs." }],
        };
      }
      const records = store.getObservationsByIds(ids);
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify({ count: records.length, observations: records }, null, 2),
          },
        ],
      };
    }

    if (toolName === "mem_save") {
      const title = typeof args.title === "string" ? args.title.trim() : "";
      const narrative = typeof args.narrative === "string" ? args.narrative.trim() : "";
      if (!title || !narrative) {
        return {
          isError: true,
          content: [{ type: "text", text: "Both `title` and `narrative` are required." }],
        };
      }

      const cwd = typeof args.cwd === "string" ? args.cwd : process.cwd();
      const project = resolveProjectInfo(cwd, false);
      store.upsertProject(project);

      const harness =
        typeof args.harness === "string"
          ? (args.harness as HarnessName)
          : detectDefaultHarness();
      const type = (typeof args.type === "string" ? args.type : "note") as ObservationType;
      const facts = Array.isArray(args.facts) ? args.facts.map(String) : [];
      const concepts = Array.isArray(args.concepts) ? args.concepts.map(String) : [];
      const files = Array.isArray(args.files)
        ? args.files.map((f) => ({
            filePath: toRepoRelativePath(String(f), project.rootPath),
            action: "modified" as const,
          }))
        : [];

      const created = store.createObservation({
        projectId: project.id,
        harness,
        gitBranch: project.gitBranch,
        type,
        title,
        narrative,
        facts,
        concepts,
        files,
      });

      if (type === "decision" || type === "handoff" || args.goal || args.blockers) {
        const existing = store.getHandoff(project.id, project.gitBranch);
        store.upsertHandoff({
          projectId: project.id,
          gitBranch: project.gitBranch,
          lastHarness: harness,
          goal: typeof args.goal === "string" ? args.goal : existing?.goal || title,
          completed: existing?.completed ?? [],
          blockers: Array.isArray(args.blockers)
            ? args.blockers.map(String)
            : existing?.blockers ?? [],
          decisions:
            type === "decision"
              ? [...(existing?.decisions ?? []), title]
              : existing?.decisions ?? [],
          touchedFiles: [
            ...(existing?.touchedFiles ?? []),
            ...files.map((f) => f.filePath),
          ],
        });
      }

      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(
              {
                saved: true,
                id: created.id,
                project: project.name,
                branch: project.gitBranch,
                harness,
                type: created.type,
                title: created.title,
              },
              null,
              2
            ),
          },
        ],
      };
    }

    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${toolName}` }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [{ type: "text", text: `Error executing ${toolName}: ${err instanceof Error ? err.message : String(err)}` }],
    };
  }
}
