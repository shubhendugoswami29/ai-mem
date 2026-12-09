import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { HarnessName } from "@ai-mem/core";
import {
  buildAntigravityPluginFiles,
  buildClaudeCodePluginFiles,
  buildCodexCliPluginFiles,
  type PluginBundleFiles,
} from "./templates.ts";

export interface InstallTarget {
  harness: HarnessName;
  dir: string;
  files: PluginBundleFiles;
  notes: string[];
}

export function getDefaultPluginDir(harness: HarnessName, home = homedir()): string {
  switch (harness) {
    case "antigravity":
      return join(home, ".gemini", "config", "plugins", "ai-mem");
    case "claude-code":
      return join(home, ".claude", "plugins", "ai-mem");
    case "codex-cli":
      return join(home, ".codex", "plugins", "ai-mem");
  }
}

export function buildInstallTarget(
  harness: HarnessName,
  binaryCmd: string,
  targetDir?: string
): InstallTarget {
  const dir = targetDir || getDefaultPluginDir(harness);
  switch (harness) {
    case "antigravity":
      return {
        harness,
        dir,
        files: buildAntigravityPluginFiles(binaryCmd),
        notes: [
          "Antigravity auto-discovers ~/.gemini/config/plugins/ai-mem/ (no manual config.json edit needed).",
        ],
      };
    case "claude-code":
      return {
        harness,
        dir,
        files: buildClaudeCodePluginFiles(binaryCmd),
        notes: [
          `Load in Claude Code via: claude --plugin-dir ${dir} (or register via /plugin).`,
        ],
      };
    case "codex-cli":
      return {
        harness,
        dir,
        files: buildCodexCliPluginFiles(binaryCmd),
        notes: [
          "Ensure `[features] hooks = true` is enabled in ~/.codex/config.toml.",
          `Or register MCP directly in ~/.codex/config.toml:\n  [mcp_servers.ai-mem]\n  command = "${binaryCmd}"\n  args = ["mcp"]`,
        ],
      };
  }
}

export function writePluginBundle(dir: string, files: PluginBundleFiles): string[] {
  const written: string[] = [];
  for (const [relPath, content] of Object.entries(files)) {
    const fullPath = join(dir, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, "utf8");
    written.push(fullPath);
  }
  return written;
}

export function checkInstalledPlugins(home = homedir()): Array<{
  harness: HarnessName;
  dir: string;
  installed: boolean;
  hasHooks: boolean;
  hasMcp: boolean;
}> {
  const checks: Array<{ harness: HarnessName; hooksFile: string; mcpFile: string }> = [
    { harness: "antigravity", hooksFile: "hooks.json", mcpFile: "mcp_config.json" },
    { harness: "claude-code", hooksFile: "hooks/hooks.json", mcpFile: ".mcp.json" },
    { harness: "codex-cli", hooksFile: "hooks/hooks.json", mcpFile: "mcp.json" },
  ];

  return checks.map(({ harness, hooksFile, mcpFile }) => {
    const dir = getDefaultPluginDir(harness, home);
    return {
      harness,
      dir,
      installed: existsSync(dir),
      hasHooks: existsSync(join(dir, hooksFile)),
      hasMcp: existsSync(join(dir, mcpFile)),
    };
  });
}
