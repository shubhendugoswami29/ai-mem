import {
  isIgnoredPath,
  toRepoRelativePath,
  type CanonicalToolVerb,
  type FileAction,
} from "@ai-mem/core";

export function normalizeToolName(rawToolName?: string): CanonicalToolVerb {
  if (!rawToolName) return "other";
  const lower = rawToolName.toLowerCase();

  if (
    lower === "read" ||
    lower === "read_file" ||
    lower === "view_file" ||
    lower === "view_file_outline" ||
    lower === "view_code_item" ||
    lower === "notebookread"
  ) {
    return "file.read";
  }

  if (
    lower === "edit" ||
    lower === "write" ||
    lower === "multiedit" ||
    lower === "apply_patch" ||
    lower === "edit_file" ||
    lower === "write_file" ||
    lower === "replace_file_content" ||
    lower === "multi_replace_file_content" ||
    lower === "write_to_file" ||
    lower === "notebookedit"
  ) {
    return "file.write";
  }

  if (
    lower === "bash" ||
    lower === "shell" ||
    lower === "run_command" ||
    lower === "execute_command" ||
    lower === "terminal"
  ) {
    return "shell.exec";
  }

  if (
    lower === "grep" ||
    lower === "glob" ||
    lower === "find" ||
    lower === "ls" ||
    lower === "grep_search" ||
    lower === "find_by_name" ||
    lower === "list_dir" ||
    lower === "ripgrep"
  ) {
    return "search.code";
  }

  if (lower.startsWith("mcp__") || lower.startsWith("mcp_") || lower.includes(":")) {
    return "mcp.call";
  }

  return "other";
}

export function extractPatchFiles(patchText: string): Array<{ path: string; action: FileAction }> {
  const results: Array<{ path: string; action: FileAction }> = [];
  const lines = patchText.split("\n");
  for (const line of lines) {
    const addMatch = line.match(/^\*\*\*\s+Add File:\s+(.+)$/);
    if (addMatch?.[1]) {
      results.push({ path: addMatch[1].trim(), action: "created" });
      continue;
    }
    const updateMatch = line.match(/^\*\*\*\s+Update File:\s+(.+)$/);
    if (updateMatch?.[1]) {
      results.push({ path: updateMatch[1].trim(), action: "modified" });
      continue;
    }
    const deleteMatch = line.match(/^\*\*\*\s+Delete File:\s+(.+)$/);
    if (deleteMatch?.[1]) {
      results.push({ path: deleteMatch[1].trim(), action: "deleted" });
      continue;
    }
    const diffMatch = line.match(/^\+\+\+\s+b\/(.+)$/);
    if (diffMatch?.[1]) {
      results.push({ path: diffMatch[1].trim(), action: "modified" });
    }
  }
  return results;
}

export function extractFilesFromTool(
  rawToolName: string | undefined,
  canonicalTool: CanonicalToolVerb,
  args: Record<string, unknown> | undefined,
  rootPath: string
): Array<{ path: string; action: FileAction }> {
  if (!args) return [];
  const found: Array<{ path: string; action: FileAction }> = [];

  const pathKeys = [
    "file_path",
    "filePath",
    "path",
    "Path",
    "TargetFile",
    "AbsolutePath",
    "target_file",
    "filename",
  ];

  const defaultAction: FileAction =
    canonicalTool === "file.read"
      ? "read"
      : rawToolName && /write/i.test(rawToolName)
      ? "created"
      : "modified";

  for (const key of pathKeys) {
    const val = args[key];
    if (typeof val === "string" && val.trim().length > 0) {
      found.push({ path: val.trim(), action: defaultAction });
    }
  }

  // Codex CLI apply_patch or patch text payloads
  for (const key of ["patch", "input", "diff", "content"]) {
    const val = args[key];
    if (typeof val === "string" && (val.includes("*** Update File:") || val.includes("*** Add File:") || val.includes("+++ b/"))) {
      found.push(...extractPatchFiles(val));
    }
  }

  // Deduplicate & filter ignored sensitive paths
  const deduped = new Map<string, FileAction>();
  for (const item of found) {
    const rel = toRepoRelativePath(item.path, rootPath);
    if (!rel || isIgnoredPath(rel, rootPath)) continue;
    deduped.set(rel, item.action);
  }

  return Array.from(deduped.entries()).map(([path, action]) => ({ path, action }));
}

export function stringifyToolResult(value: unknown, maxLen = 4000): string | undefined {
  if (value === undefined || value === null) return undefined;
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = String(value);
    }
  }
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen)}\n...[truncated ${text.length - maxLen} chars]`;
}

export function detectGitOp(canonicalTool: CanonicalToolVerb, args?: Record<string, unknown>): CanonicalToolVerb {
  if (canonicalTool !== "shell.exec" || !args) return canonicalTool;
  const cmd = String(args.command ?? args.CommandLine ?? args.cmd ?? "");
  if (/^\s*git\s+(commit|checkout|switch|merge|rebase|cherry-pick|branch|stash)\b/.test(cmd)) {
    return "git.op";
  }
  return canonicalTool;
}
