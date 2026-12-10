import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import rootPkg from "../../../package.json";
import { resolveHomeDir } from "./config.ts";

export const AI_MEM_VERSION: string = String(rootPkg.version || "0.1.0");
export const DEFAULT_AI_MEM_REPO = "shubhendugoswami29/ai-mem";
export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface ReleaseAsset {
  name: string;
  browserDownloadUrl: string;
  size?: number;
}

export interface ReleaseInfo {
  tagName: string;
  version: string;
  releaseUrl: string;
  publishedAt?: string;
  assets: ReleaseAsset[];
}

export interface UpdateCheckCache {
  checkedAt: string;
  latestVersion: string;
  tagName?: string;
  releaseUrl: string;
  repo: string;
}

export interface UpdateStatus {
  available: boolean;
  currentVersion: string;
  latestVersion?: string;
  tagName?: string;
  releaseUrl?: string;
  checkedAt?: string;
  disabled?: boolean;
}

export function getAiMemRepo(): string {
  return process.env.AI_MEM_REPO || DEFAULT_AI_MEM_REPO;
}

export function isUpdateCheckDisabled(): boolean {
  const val = (process.env.AI_MEM_NO_UPDATE_CHECK || "").trim().toLowerCase();
  return val === "1" || val === "true" || val === "yes";
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, "");
}

/**
 * Returns -1 if a < b, 0 if a === b, 1 if a > b.
 * Handles semver core + optional prerelease suffixes (e.g. 0.2.0-beta.1 < 0.2.0).
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const [aCore = "0.0.0", aPre = ""] = normalizeVersion(a).split("-", 2);
  const [bCore = "0.0.0", bPre = ""] = normalizeVersion(b).split("-", 2);

  const aParts = aCore.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const bParts = bCore.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(aParts.length, bParts.length, 3);

  for (let i = 0; i < len; i++) {
    const av = aParts[i] ?? 0;
    const bv = bParts[i] ?? 0;
    if (av < bv) return -1;
    if (av > bv) return 1;
  }

  // Stable release > prerelease of same core version
  if (!aPre && bPre) return 1;
  if (aPre && !bPre) return -1;
  if (aPre && bPre) {
    if (aPre < bPre) return -1;
    if (aPre > bPre) return 1;
  }
  return 0;
}

export function getUpdateCachePath(homeDir = resolveHomeDir()): string {
  return join(homeDir, "update-check.json");
}

export function readUpdateCheckCache(homeDir = resolveHomeDir()): UpdateCheckCache | null {
  const cachePath = getUpdateCachePath(homeDir);
  if (!existsSync(cachePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(cachePath, "utf8")) as Partial<UpdateCheckCache>;
    if (!parsed.latestVersion || !parsed.checkedAt) return null;
    return {
      checkedAt: String(parsed.checkedAt),
      latestVersion: normalizeVersion(String(parsed.latestVersion)),
      tagName: parsed.tagName ? String(parsed.tagName) : `v${normalizeVersion(String(parsed.latestVersion))}`,
      releaseUrl:
        parsed.releaseUrl ||
        `https://github.com/${parsed.repo || getAiMemRepo()}/releases/tag/v${normalizeVersion(String(parsed.latestVersion))}`,
      repo: parsed.repo || getAiMemRepo(),
    };
  } catch {
    return null;
  }
}

export function writeUpdateCheckCache(cache: UpdateCheckCache, homeDir = resolveHomeDir()): void {
  const cachePath = getUpdateCachePath(homeDir);
  try {
    mkdirSync(dirname(cachePath), { recursive: true });
    writeFileSync(cachePath, JSON.stringify(cache, null, 2) + "\n", "utf8");
  } catch {
    // Non-fatal in read-only or sandboxed environments
  }
}

export function isUpdateCacheStale(
  cache: UpdateCheckCache | null,
  ttlMs = UPDATE_CHECK_TTL_MS,
  nowMs = Date.now()
): boolean {
  if (!cache) return true;
  const ts = Date.parse(cache.checkedAt);
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts >= ttlMs;
}

/**
 * Pure local synchronous check (never hits network). Safe on hot hook paths (<0.2ms).
 */
export function readCachedUpdateStatus(
  homeDir = resolveHomeDir(),
  currentVersion = AI_MEM_VERSION
): UpdateStatus {
  const current = normalizeVersion(currentVersion);
  if (isUpdateCheckDisabled()) {
    return { available: false, currentVersion: current, disabled: true };
  }
  const cache = readUpdateCheckCache(homeDir);
  if (!cache) {
    return { available: false, currentVersion: current };
  }
  const available = compareSemver(current, cache.latestVersion) < 0;
  return {
    available,
    currentVersion: current,
    latestVersion: cache.latestVersion,
    tagName: cache.tagName,
    releaseUrl: cache.releaseUrl,
    checkedAt: cache.checkedAt,
  };
}

export function formatUpdateBannerLine(status: UpdateStatus): string | null {
  if (!status.available || !status.latestVersion) return null;
  return `⬆ Update available: ai-mem v${status.currentVersion} → v${status.latestVersion} · run \`ai-mem update\``;
}

export async function fetchGitHubRelease(options: {
  repo?: string;
  version?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<ReleaseInfo | null> {
  const repo = options.repo || getAiMemRepo();
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 4000;
  const endpoint =
    options.version && options.version !== "latest"
      ? `https://api.github.com/repos/${repo}/releases/tags/${options.version.startsWith("v") ? options.version : `v${options.version}`}`
      : `https://api.github.com/repos/${repo}/releases/latest`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(endpoint, {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": `ai-mem/${AI_MEM_VERSION}`,
      },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      tag_name?: string;
      html_url?: string;
      published_at?: string;
      assets?: Array<{ name?: string; browser_download_url?: string; size?: number }>;
    };
    if (!data.tag_name) return null;
    const version = normalizeVersion(data.tag_name);
    return {
      tagName: data.tag_name,
      version,
      releaseUrl: data.html_url || `https://github.com/${repo}/releases/tag/${data.tag_name}`,
      publishedAt: data.published_at,
      assets: (data.assets ?? [])
        .filter((a): a is { name: string; browser_download_url: string; size?: number } =>
          Boolean(a.name && a.browser_download_url)
        )
        .map((a) => ({
          name: a.name,
          browserDownloadUrl: a.browser_download_url,
          size: a.size,
        })),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function refreshUpdateCheck(options: {
  homeDir?: string;
  currentVersion?: string;
  repo?: string;
  force?: boolean;
  ttlMs?: number;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
} = {}): Promise<UpdateStatus> {
  const homeDir = options.homeDir ?? resolveHomeDir();
  const currentVersion = normalizeVersion(options.currentVersion ?? AI_MEM_VERSION);

  if (isUpdateCheckDisabled() && !options.force) {
    return { available: false, currentVersion, disabled: true };
  }

  const existing = readUpdateCheckCache(homeDir);
  if (!options.force && !isUpdateCacheStale(existing, options.ttlMs)) {
    return readCachedUpdateStatus(homeDir, currentVersion);
  }

  const repo = options.repo || getAiMemRepo();
  const release = await fetchGitHubRelease({
    repo,
    timeoutMs: options.timeoutMs ?? 4000,
    fetchImpl: options.fetchImpl,
  });

  if (!release) {
    return readCachedUpdateStatus(homeDir, currentVersion);
  }

  const cache: UpdateCheckCache = {
    checkedAt: new Date().toISOString(),
    latestVersion: release.version,
    tagName: release.tagName,
    releaseUrl: release.releaseUrl,
    repo,
  };
  writeUpdateCheckCache(cache, homeDir);

  return {
    available: compareSemver(currentVersion, release.version) < 0,
    currentVersion,
    latestVersion: release.version,
    tagName: release.tagName,
    releaseUrl: release.releaseUrl,
    checkedAt: cache.checkedAt,
  };
}
