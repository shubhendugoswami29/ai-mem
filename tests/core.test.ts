import { describe, expect, test } from "bun:test";
import {
  computeProjectId,
  isIgnoredPath,
  isSelfMemoryTool,
  MemoryStore,
  normalizeGitRemote,
  redactObject,
  redactText,
} from "@ai-mem/core";

describe("core: project identity", () => {
  test("normalizes ssh and https remotes to identical project id", () => {
    const ssh = normalizeGitRemote("git@github.com:AcmeCorp/Api-Server.git");
    const https = normalizeGitRemote("https://github.com/acmecorp/api-server.git");
    expect(ssh).toBe("github.com/acmecorp/api-server");
    expect(https).toBe("github.com/acmecorp/api-server");
    expect(computeProjectId(ssh, "/tmp/worktree-a")).toBe(
      computeProjectId(https, "/tmp/worktree-b")
    );
  });
});

describe("core: privacy & redaction", () => {
  test("redacts private tags, api keys, jwts, and env secrets", () => {
    const input = [
      "Normal note <private>super secret salary</private>",
      "OPENAI_API_KEY=sk-proj-abcdefghijklmnopqrstuvwxyz12345",
      "GOOGLE=AIzaSyA1234567890123456789012345678901",
      "GH=ghp_1234567890abcdefghij1234567890",
      "Authorization: Bearer abcdefghijklmnopqrstuvwxyz123456",
    ].join("\n");

    const cleaned = redactText(input);
    expect(cleaned).not.toContain("super secret salary");
    expect(cleaned).not.toContain("sk-proj-");
    expect(cleaned).not.toContain("AIzaSy");
    expect(cleaned).not.toContain("ghp_");
    expect(cleaned).toContain("[REDACTED:private]");
    expect(cleaned).toContain("[REDACTED:bearer]");
  });

  test("redacts sensitive object keys and detects ignored/self tools", () => {
    const obj = redactObject({ apiKey: "secret-value-12345", file: "src/app.ts" });
    expect(obj.apiKey).toBe("[REDACTED:field]");
    expect(obj.file).toBe("src/app.ts");
    expect(isIgnoredPath(".env.local")).toBe(true);
    expect(isIgnoredPath("certs/server.pem")).toBe(true);
    expect(isIgnoredPath("src/auth.ts")).toBe(false);
    expect(isSelfMemoryTool("mcp__ai-mem__mem_search")).toBe(true);
    expect(isSelfMemoryTool("mem_save")).toBe(true);
    expect(isSelfMemoryTool("edit_file")).toBe(false);
  });
});

describe("core: SQLite WAL + FTS5 search & timeline", () => {
  test("stores, searches, filters, and builds cross-harness timeline", () => {
    const store = new MemoryStore(":memory:");
    const project = {
      id: "proj_1",
      name: "acme/api",
      rootPath: "/repo",
      gitRemote: "github.com/acme/api",
      gitBranch: "feat/rs256",
      gitDirtyFiles: [],
    };
    store.upsertProject(project);

    const o1 = store.createObservation({
      projectId: project.id,
      harness: "claude-code",
      gitBranch: "feat/rs256",
      type: "decision",
      title: "Migrate JWT verification from HS256 to RS256",
      narrative: "Selected RS256 with JWKS rotation and 5m cache TTL.",
      facts: ["Keep ALLOW_LEGACY_JWT=1 fallback until v2.4"],
      concepts: ["auth", "jwt"],
      files: [{ filePath: "src/auth/verify.ts", action: "modified" }],
    });

    const o2 = store.createObservation({
      projectId: project.id,
      harness: "codex-cli",
      gitBranch: "feat/rs256",
      type: "bugfix",
      title: "Fix JWKS key cache race condition",
      narrative: "Serialized concurrent JWKS refresh requests using a single in-flight promise.",
      concepts: ["auth", "cache"],
      files: [{ filePath: "src/auth/jwks.ts", action: "modified" }],
    });

    const o3 = store.createObservation({
      projectId: project.id,
      harness: "antigravity",
      gitBranch: "feat/rs256",
      type: "gotcha",
      title: "Integration tests require REDIS_URL unset for in-memory mock",
      narrative: "Local Redis causes flaky TTL tests unless REDIS_URL is cleared.",
      concepts: ["test", "redis"],
      files: [{ filePath: "tests/auth.spec.ts", action: "read" }],
    });

    // FTS5 search
    const jwtMatches = store.searchObservations({ projectId: project.id, query: "RS256 JWKS" });
    expect(jwtMatches.length).toBeGreaterThanOrEqual(2);
    expect(jwtMatches.map((m) => m.id)).toContain(o1.id);
    expect(jwtMatches.map((m) => m.id)).toContain(o2.id);

    // Filter by harness
    const agyOnly = store.searchObservations({ projectId: project.id, harness: "antigravity" });
    expect(agyOnly.map((m) => m.id)).toEqual([o3.id]);

    // Timeline across all 3 harnesses
    const timeline = store.getTimeline(o2.id, 2, 2);
    expect(timeline.map((t) => t.harness)).toEqual(["claude-code", "codex-cli", "antigravity"]);

    // Full details fetch
    const details = store.getObservationsByIds([o1.id]);
    expect(details[0]?.facts).toContain("Keep ALLOW_LEGACY_JWT=1 fallback until v2.4");

    // Handoff + rendered context bundle
    store.upsertHandoff({
      projectId: project.id,
      gitBranch: "feat/rs256",
      lastHarness: "claude-code",
      goal: "Finish RS256 migration",
      completed: ["Updated verify.ts"],
      blockers: ["tests/auth.spec.ts failing on expired kid"],
      decisions: ["Use 5m JWKS TTL"],
      touchedFiles: ["src/auth/verify.ts"],
    });

    const bundle = store.buildContextBundle(project, 5);
    expect(bundle.rendered).toContain("<ai-mem-context");
    expect(bundle.rendered).toContain('last_harness="claude-code"');
    expect(bundle.rendered).toContain("Finish RS256 migration");
    expect(bundle.rendered).toContain("antigravity");

    store.close();
  });
});
