import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  compareSemver,
  formatUpdateBannerLine,
  getDefaultConfig,
  MemoryStore,
  readCachedUpdateStatus,
  writeUpdateCheckCache,
} from "@ai-mem/core";
import {
  computeSha256Hex,
  detectReleaseAssetName,
  parseChecksumForAsset,
  performSelfUpdate,
  verifySha256,
} from "../packages/cli/src/updater.ts";

const tempDirs: string[] = [];
function makeTempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  delete process.env.AI_MEM_NO_UPDATE_CHECK;
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("updater: semver & cached update prompt", () => {
  test("compares semver versions including leading v and prereleases", () => {
    expect(compareSemver("0.1.0", "0.2.0")).toBe(-1);
    expect(compareSemver("v0.1.0", "v0.1.0")).toBe(0);
    expect(compareSemver("0.10.0", "0.2.0")).toBe(1);
    expect(compareSemver("0.2.0-beta.1", "0.2.0")).toBe(-1);
    expect(compareSemver("1.0.0", "0.9.9")).toBe(1);
  });

  test("injects update notice into SessionStart userBanner only (never LLM rendered context)", () => {
    const homeDir = makeTempDir("ai-mem-update-banner-");
    writeUpdateCheckCache(
      {
        checkedAt: new Date().toISOString(),
        latestVersion: "9.9.9",
        tagName: "v9.9.9",
        releaseUrl: "https://github.com/shubhendugoswami29/ai-mem/releases/tag/v9.9.9",
        repo: "shubhendugoswami29/ai-mem",
      },
      homeDir
    );

    const status = readCachedUpdateStatus(homeDir, "0.1.0");
    expect(status.available).toBe(true);
    expect(formatUpdateBannerLine(status)).toContain("v0.1.0 → v9.9.9");

    const store = new MemoryStore(join(homeDir, "memory.db"));
    const project = {
      id: "proj_update_test",
      name: "acme/api",
      rootPath: "/repo",
      gitRemote: "github.com/acme/api",
      gitBranch: "main",
      gitDirtyFiles: [],
    };
    store.upsertProject(project);
    store.createObservation({
      projectId: project.id,
      harness: "pi",
      gitBranch: "main",
      type: "decision",
      title: "Use cached update check off hot path",
      narrative: "Never block hooks with network calls.",
    });

    const bundle = store.buildContextBundle(project);
    expect(bundle.userBanner).toContain("Update available: ai-mem");
    expect(bundle.userBanner).toContain("ai-mem update");
    expect(bundle.rendered).not.toContain("Update available");

    // Opt-out hides notice immediately
    process.env.AI_MEM_NO_UPDATE_CHECK = "1";
    const muted = store.buildContextBundle(project);
    expect(muted.userBanner).not.toContain("Update available");
    store.close();
  });
});

describe("updater: checksum verification & self-update flow", () => {
  test("parses sha256sum lines and verifies binary digest", () => {
    const payload = new TextEncoder().encode("fake-ai-mem-binary-".repeat(200));
    const digest = computeSha256Hex(payload);
    const checksums = [
      `${"a".repeat(64)}  ai-mem-linux-x64`,
      `${digest}  ai-mem-darwin-arm64`,
    ].join("\n");

    expect(parseChecksumForAsset(checksums, "ai-mem-darwin-arm64")).toBe(digest);
    expect(parseChecksumForAsset(checksums, "ai-mem-missing")).toBeNull();
    expect(verifySha256(payload, digest)).toBe(true);
    expect(verifySha256(payload, "0".repeat(64))).toBe(false);
  });

  test("supports --check, interactive decline, verified binary replacement, and checksum mismatch rejection", async () => {
    const homeDir = makeTempDir("ai-mem-selfupdate-");
    const binDir = makeTempDir("ai-mem-bin-");
    const targetBin = join(binDir, "ai-mem");
    writeFileSync(targetBin, "old-binary", "utf8");

    const assetName = detectReleaseAssetName();
    const newBinary = new TextEncoder().encode("#!/bin/sh\necho ai-mem-9.9.9\n" + "x".repeat(2048));
    const goodDigest = computeSha256Hex(newBinary);

    let serveBadChecksum = false;
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/releases/latest")) {
        return new Response(
          JSON.stringify({
            tag_name: "v9.9.9",
            html_url: "https://github.com/shubhendugoswami29/ai-mem/releases/tag/v9.9.9",
            assets: [
              { name: assetName, browser_download_url: `https://example.test/${assetName}` },
              { name: "checksums.txt", browser_download_url: "https://example.test/checksums.txt" },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }
      if (url.endsWith("/checksums.txt")) {
        const digest = serveBadChecksum ? "f".repeat(64) : goodDigest;
        return new Response(`${digest}  ${assetName}\n`, { status: 200 });
      }
      if (url.endsWith(`/${assetName}`)) {
        return new Response(newBinary, { status: 200 });
      }
      return new Response("not found", { status: 404 });
    }) as typeof fetch;

    const config = getDefaultConfig(homeDir);

    // 1. --check only
    const checkRes = await performSelfUpdate(config, { checkOnly: true, fetchImpl: mockFetch });
    expect(checkRes.updated).toBe(false);
    expect(checkRes.latestVersion).toBe("9.9.9");
    expect(checkRes.message).toContain("Update available");

    // 2. Interactive decline leaves existing binary untouched
    const cancelRes = await performSelfUpdate(config, {
      binaryPath: targetBin,
      noRestart: true,
      fetchImpl: mockFetch,
      promptConfirm: async () => false,
    });
    expect(cancelRes.updated).toBe(false);
    expect(readFileSync(targetBin, "utf8")).toBe("old-binary");

    // 3. Corrupted checksum aborts before replacing binary
    serveBadChecksum = true;
    await expect(
      performSelfUpdate(config, {
        yes: true,
        binaryPath: targetBin,
        noRestart: true,
        fetchImpl: mockFetch,
      })
    ).rejects.toThrow("SHA-256 checksum mismatch");
    expect(readFileSync(targetBin, "utf8")).toBe("old-binary");

    // 4. Valid checksum replaces binary atomically with executable permissions
    serveBadChecksum = false;
    const applyRes = await performSelfUpdate(config, {
      yes: true,
      binaryPath: targetBin,
      noRestart: true,
      skipReinstall: true,
      fetchImpl: mockFetch,
    });
    expect(applyRes.updated).toBe(true);
    expect(applyRes.latestVersion).toBe("9.9.9");
    expect(readFileSync(targetBin, "utf8")).toContain("ai-mem-9.9.9");
    expect((statSync(targetBin).mode & 0o111) !== 0).toBe(true);
  });
});
