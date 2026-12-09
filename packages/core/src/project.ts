import { createHash } from "node:crypto";
import { basename, isAbsolute, relative, resolve } from "node:path";
import type { ProjectInfo } from "./types.ts";

function runGit(cwd: string, args: string[]): string | null {
  try {
    const proc = Bun.spawnSync(["git", "-C", cwd, ...args], {
      stdout: "pipe",
      stderr: "pipe",
    });
    if (proc.exitCode !== 0) return null;
    const text = new TextDecoder().decode(proc.stdout).trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

export function normalizeGitRemote(remote: string): string {
  let cleaned = remote.trim();
  // git@github.com:org/repo.git -> github.com/org/repo
  cleaned = cleaned.replace(/^ssh:\/\/git@/, "");
  cleaned = cleaned.replace(/^git@([^:]+):/, "$1/");
  cleaned = cleaned.replace(/^https?:\/\//, "");
  cleaned = cleaned.replace(/\.git$/, "");
  cleaned = cleaned.replace(/\/+$/, "");
  return cleaned.toLowerCase();
}

export function computeProjectId(gitRemote: string | null, rootPath: string): string {
  const key = gitRemote ? `remote:${normalizeGitRemote(gitRemote)}` : `path:${resolve(rootPath)}`;
  return createHash("sha256").update(key).digest("hex").slice(0, 16);
}

export function resolveProjectInfo(cwd: string, includeGitStatus = true): ProjectInfo {
  const absCwd = resolve(cwd || process.cwd());
  const gitRoot = runGit(absCwd, ["rev-parse", "--show-toplevel"]);
  const rootPath = gitRoot ? resolve(gitRoot) : absCwd;
  const rawRemote = gitRoot ? runGit(rootPath, ["remote", "get-url", "origin"]) : null;
  const gitRemote = rawRemote ? normalizeGitRemote(rawRemote) : null;
  const gitBranch = (gitRoot ? runGit(rootPath, ["rev-parse", "--abbrev-ref", "HEAD"]) : null) || "default";

  let gitDirtyFiles: string[] = [];
  if (gitRoot && includeGitStatus) {
    const statusOut = runGit(rootPath, ["status", "--short"]);
    if (statusOut) {
      gitDirtyFiles = statusOut
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 20);
    }
  }

  const name = gitRemote
    ? gitRemote.split("/").slice(-2).join("/")
    : basename(rootPath) || "workspace";

  return {
    id: computeProjectId(gitRemote, rootPath),
    name,
    rootPath,
    gitRemote,
    gitBranch,
    gitDirtyFiles,
  };
}

export function toRepoRelativePath(filePath: string, rootPath: string): string {
  if (!filePath) return filePath;
  const normalized = filePath.trim();
  if (!isAbsolute(normalized)) {
    return normalized.replace(/^\.\//, "");
  }
  const rel = relative(rootPath, normalized);
  if (rel && !rel.startsWith("..") && !isAbsolute(rel)) {
    return rel;
  }
  return normalized;
}
