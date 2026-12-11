import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  AI_MEM_VERSION,
  compareSemver,
  fetchGitHubRelease,
  getAiMemRepo,
  normalizeVersion,
  writeUpdateCheckCache,
  type AiMemConfig,
} from "@ai-mem/core";
import { isDaemonHealthy } from "@ai-mem/daemon";
import { checkInstalledPlugins } from "./install.ts";
import { getLaunchAgentPath } from "./service.ts";

export function detectReleaseAssetName(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch
): string {
  const os = platform === "darwin" ? "darwin" : platform === "linux" ? "linux" : null;
  if (!os) {
    throw new Error(`Unsupported OS for prebuilt self-update: ${platform} (supported: macOS, Linux)`);
  }
  const cpu = arch === "arm64" ? "arm64" : arch === "x64" ? "x64" : null;
  if (!cpu) {
    throw new Error(`Unsupported CPU architecture: ${arch} (supported: arm64, x64)`);
  }
  return `ai-mem-${os}-${cpu}`;
}

export function parseChecksumForAsset(checksumsText: string, assetName: string): string | null {
  for (const rawLine of checksumsText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
    if (match?.[1] && match[2]?.trim() === assetName) {
      return match[1].toLowerCase();
    }
  }
  return null;
}

export function computeSha256Hex(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export function verifySha256(bytes: Uint8Array, expectedHex: string): boolean {
  return computeSha256Hex(bytes) === expectedHex.trim().toLowerCase();
}

export function resolveInstallBinaryPath(overridePath?: string): string {
  if (overridePath) return resolve(overridePath);
  const execPath = process.execPath;
  const isCompiled = !execPath.endsWith("/bun") && !execPath.endsWith("\\bun.exe");
  if (isCompiled) return execPath;
  return join(homedir(), ".local", "bin", "ai-mem");
}

export function installDownloadedBinary(bytes: Uint8Array, targetPath: string): void {
  mkdirSync(dirname(targetPath), { recursive: true });
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  writeFileSync(tmpPath, bytes);
  chmodSync(tmpPath, 0o755);

  try {
    // Remove old binary before replacing so Apple Silicon AMFI vnode signature cache never SIGKILLs
    if (existsSync(targetPath)) {
      unlinkSync(targetPath);
    }
    renameSync(tmpPath, targetPath);
    chmodSync(targetPath, 0o755);
  } catch (err) {
    try {
      if (existsSync(tmpPath)) unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    throw err;
  }

  if (process.platform === "darwin") {
    spawnSync("codesign", ["--force", "-s", "-", targetPath], { stdio: "ignore" });
  }
}

export interface SelfUpdateOptions {
  checkOnly?: boolean;
  version?: string;
  force?: boolean;
  yes?: boolean;
  binaryPath?: string;
  noRestart?: boolean;
  skipReinstall?: boolean;
  userHomeDir?: string;
  fetchImpl?: typeof fetch;
  promptConfirm?: (question: string) => Promise<boolean>;
}

export interface SelfUpdateResult {
  updated: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  targetPath?: string;
  message: string;
}

async function defaultPromptConfirm(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return true;
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = (await rl.question(question)).trim().toLowerCase();
    return answer === "" || answer === "y" || answer === "yes";
  } finally {
    rl.close();
  }
}

export async function performSelfUpdate(
  config: AiMemConfig,
  options: SelfUpdateOptions = {}
): Promise<SelfUpdateResult> {
  const repo = getAiMemRepo();
  const fetchFn = options.fetchImpl ?? fetch;
  const currentVersion = normalizeVersion(AI_MEM_VERSION);

  const release = await fetchGitHubRelease({
    repo,
    version: options.version,
    timeoutMs: 8000,
    fetchImpl: fetchFn,
  });

  if (!release) {
    const targetDesc = options.version ? `release ${options.version}` : "a published GitHub release";
    return {
      updated: false,
      currentVersion,
      message: `Could not find ${targetDesc} at github.com/${repo}. (If no release is tagged yet, rebuild from source or run install.sh.)`,
    };
  }

  writeUpdateCheckCache(
    {
      checkedAt: new Date().toISOString(),
      latestVersion: release.version,
      tagName: release.tagName,
      releaseUrl: release.releaseUrl,
      repo,
    },
    config.homeDir
  );

  const cmp = compareSemver(currentVersion, release.version);
  if (options.checkOnly) {
    if (cmp < 0) {
      return {
        updated: false,
        currentVersion,
        latestVersion: release.version,
        releaseUrl: release.releaseUrl,
        message: `Update available: ai-mem v${currentVersion} → v${release.version}\nRelease: ${release.releaseUrl}\nRun \`ai-mem update\` to install.`,
      };
    }
    return {
      updated: false,
      currentVersion,
      latestVersion: release.version,
      releaseUrl: release.releaseUrl,
      message: `ai-mem v${currentVersion} is up to date (latest: v${release.version}).`,
    };
  }

  if (cmp >= 0 && !options.force) {
    return {
      updated: false,
      currentVersion,
      latestVersion: release.version,
      releaseUrl: release.releaseUrl,
      message: `ai-mem v${currentVersion} is already up to date (latest: v${release.version}). Use --force to reinstall.`,
    };
  }

  const confirmFn = options.promptConfirm ?? defaultPromptConfirm;
  if (!options.yes) {
    const confirmed = await confirmFn(
      `Update ai-mem v${currentVersion} → v${release.version}? [Y/n] `
    );
    if (!confirmed) {
      return {
        updated: false,
        currentVersion,
        latestVersion: release.version,
        releaseUrl: release.releaseUrl,
        message: "Update cancelled.",
      };
    }
  }

  const assetName = detectReleaseAssetName();
  const matchedAsset = release.assets.find((a) => a.name === assetName);
  const assetUrl =
    matchedAsset?.browserDownloadUrl ??
    `https://github.com/${repo}/releases/download/${release.tagName}/${assetName}`;

  const binRes = await fetchFn(assetUrl, {
    headers: { "User-Agent": `ai-mem/${currentVersion}` },
  });
  if (!binRes.ok) {
    throw new Error(`Failed to download ${assetName} (${binRes.status} ${binRes.statusText})`);
  }
  const binaryBytes = new Uint8Array(await binRes.arrayBuffer());
  if (binaryBytes.byteLength < 1024) {
    throw new Error(`Downloaded binary ${assetName} appears truncated (${binaryBytes.byteLength} bytes).`);
  }

  // Verify SHA-256 checksum when checksums.txt is published with the release
  const checksumAsset = release.assets.find((a) => a.name === "checksums.txt");
  const checksumUrl =
    checksumAsset?.browserDownloadUrl ??
    `https://github.com/${repo}/releases/download/${release.tagName}/checksums.txt`;
  try {
    const sumRes = await fetchFn(checksumUrl, {
      headers: { "User-Agent": `ai-mem/${currentVersion}` },
    });
    if (sumRes.ok) {
      const expected = parseChecksumForAsset(await sumRes.text(), assetName);
      if (expected && !verifySha256(binaryBytes, expected)) {
        const actual = computeSha256Hex(binaryBytes);
        throw new Error(
          `SHA-256 checksum mismatch for ${assetName} (expected ${expected}, got ${actual}). Aborting update.`
        );
      }
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("SHA-256 checksum mismatch")) {
      throw err;
    }
    // Checksums file unavailable; proceed cleanly
  }

  const targetPath = resolveInstallBinaryPath(options.binaryPath);
  const wasDaemonRunning = options.noRestart ? false : await isDaemonHealthy(config);
  const previouslyInstalled = options.skipReinstall
    ? []
    : checkInstalledPlugins(options.userHomeDir).filter((p) => p.installed);

  installDownloadedBinary(binaryBytes, targetPath);

  // Refresh installed harness bundles/extensions with the newly updated binary
  if (previouslyInstalled.length > 0) {
    const flagMap: Record<string, string> = {
      antigravity: "--agy",
      "claude-code": "--claude",
      "codex-cli": "--codex",
      pi: "--pi",
    };
    const harnessFlags = previouslyInstalled
      .map((p) => flagMap[p.harness])
      .filter((f): f is string => Boolean(f));
    if (harnessFlags.length > 0) {
      spawnSync(targetPath, ["install", ...harnessFlags, "--binary", targetPath], {
        stdio: "ignore",
      });
    }
  }

  // Restart running daemon so the new binary serves IPC + viewer immediately
  if (wasDaemonRunning && !options.noRestart) {
    if (existsSync(config.pidPath)) {
      const oldPid = Number(readFileSync(config.pidPath, "utf8").trim());
      if (Number.isFinite(oldPid) && oldPid > 0) {
        try {
          process.kill(oldPid, "SIGTERM");
        } catch {
          // ignore
        }
      }
    }
    spawnSync("pkill", ["-f", "ai-mem daemon run"], { stdio: "ignore" });

    const launchdPlist = getLaunchAgentPath();
    let restartedViaLaunchd = false;
    if (process.platform === "darwin" && existsSync(launchdPlist)) {
      const uid = typeof process.getuid === "function" ? process.getuid() : undefined;
      if (uid !== undefined) {
        const res = spawnSync("launchctl", ["kickstart", "-k", `gui/${uid}/com.ai-mem.daemon`], {
          stdio: "ignore",
        });
        restartedViaLaunchd = res.status === 0;
      }
    }
    if (!restartedViaLaunchd) {
      spawnSync(targetPath, ["daemon", "start"], { stdio: "ignore" });
    }
  }

  return {
    updated: true,
    currentVersion,
    latestVersion: release.version,
    releaseUrl: release.releaseUrl,
    targetPath,
    message: `Updated ai-mem v${currentVersion} → v${release.version} (${targetPath})`,
  };
}
