import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { HarnessName } from "@ai-mem/core";
import {
  buildAntigravityPluginFiles,
  buildClaudeCodePluginFiles,
  buildCodexCliPluginFiles,
  buildCodexHooksObject,
  buildPiExtensionSource,
  buildPiPluginFiles,
  SHARED_RULES_MD,
  SHARED_SKILL_MD,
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
    case "pi":
      return join(home, ".pi", "agent");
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
          `Bundled plugin written to ${dir} and wired into ~/.claude/settings.json + ~/.claude/skills/ai-mem-workflow/.`,
        ],
      };
    case "codex-cli":
      return {
        harness,
        dir,
        files: buildCodexCliPluginFiles(binaryCmd),
        notes: [
          "Wired ~/.codex/config.toml ([mcp_servers.ai-mem]), ~/.codex/hooks.json, ~/.codex/AGENTS.md, and ~/.codex/skills/ai-mem-workflow/.",
          "On next Codex launch, approve the one-time hook trust prompt for ai-mem hooks if shown.",
        ],
      };
    case "pi":
      return {
        harness,
        dir,
        files: buildPiPluginFiles(binaryCmd),
        notes: [
          "Installed native Pi extension -> ~/.pi/agent/extensions/ai-mem.ts (lifecycle hooks + native mem_* tools + /handoff & /mem commands).",
          "Wired ~/.pi/agent/AGENTS.md and ~/.pi/agent/skills/ai-mem-workflow/SKILL.md. Run /reload inside an open Pi session to activate.",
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

function upsertMarkedMarkdown(filePath: string, body: string): void {
  const START = "<!-- ai-mem:start -->";
  const END = "<!-- ai-mem:end -->";
  const block = `${START}\n${body.trim()}\n${END}\n`;

  mkdirSync(dirname(filePath), { recursive: true });
  if (!existsSync(filePath)) {
    writeFileSync(filePath, block, "utf8");
    return;
  }
  const existing = readFileSync(filePath, "utf8");
  const startIdx = existing.indexOf(START);
  const endIdx = existing.indexOf(END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const updated =
      existing.slice(0, startIdx) + block.trimEnd() + existing.slice(endIdx + END.length);
    writeFileSync(filePath, updated, "utf8");
  } else {
    const sep = existing.endsWith("\n") ? "\n" : "\n\n";
    writeFileSync(filePath, `${existing}${sep}${block}`, "utf8");
  }
}

type HookGroup = { matcher?: string; hooks: Array<{ type: string; command: string; timeout?: number }> };

function mergeHooksJson(
  filePath: string,
  incomingHooks: Record<string, HookGroup[]>,
  commandSignature: string
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  let doc: { hooks?: Record<string, HookGroup[]>; [k: string]: unknown } = {};
  if (existsSync(filePath)) {
    try {
      doc = JSON.parse(readFileSync(filePath, "utf8")) as typeof doc;
    } catch {
      doc = {};
    }
  }
  const existingHooks: Record<string, HookGroup[]> = { ...(doc.hooks ?? {}) };

  for (const [eventName, groups] of Object.entries(incomingHooks)) {
    const current = Array.isArray(existingHooks[eventName]) ? existingHooks[eventName]! : [];
    // Remove any previous ai-mem hook entries so updates are clean and idempotent
    const filtered = current.filter(
      (g) => !g.hooks?.some((h) => typeof h.command === "string" && h.command.includes(commandSignature))
    );
    existingHooks[eventName] = [...filtered, ...groups];
  }

  doc.hooks = existingHooks;
  writeFileSync(filePath, JSON.stringify(doc, null, 2) + "\n", "utf8");
}

/**
 * Wires Codex CLI's real global config files so MCP, hooks, rules, and skill work immediately:
 *  - ~/.codex/config.toml  -> [mcp_servers.ai-mem]
 *  - ~/.codex/hooks.json   -> SessionStart, UserPromptSubmit, PostToolUse, Stop
 *  - ~/.codex/AGENTS.md    -> Shared progressive-disclosure rules
 *  - ~/.codex/skills/ai-mem-workflow/SKILL.md
 */
export function wireCodexGlobalConfig(binaryCmd: string, home = homedir()): string[] {
  const codexDir = join(home, ".codex");
  const touched: string[] = [];

  // 1. Register global hooks in ~/.codex/hooks.json
  const hooksPath = join(codexDir, "hooks.json");
  const codexHooks = buildCodexHooksObject(binaryCmd).hooks;
  mergeHooksJson(hooksPath, codexHooks, "hook codex-cli");
  touched.push(hooksPath);

  // 2. Register [mcp_servers.ai-mem] in ~/.codex/config.toml (idempotent, non-destructive)
  const configPath = join(codexDir, "config.toml");
  mkdirSync(codexDir, { recursive: true });
  const existingToml = existsSync(configPath) ? readFileSync(configPath, "utf8") : "";
  const mcpBlock = [
    "[mcp_servers.ai-mem]",
    `command = "${binaryCmd.replace(/"/g, '\\"')}"`,
    'args = ["mcp"]',
    "",
    "[mcp_servers.ai-mem.env]",
    'AI_MEM_HARNESS = "codex-cli"',
    "",
  ].join("\n");

  if (!/^\s*\[mcp_servers\.ai-mem\]/m.test(existingToml)) {
    const sep = existingToml.length === 0 ? "" : existingToml.endsWith("\n") ? "\n" : "\n\n";
    writeFileSync(configPath, `${existingToml}${sep}${mcpBlock}`, "utf8");
  }
  touched.push(configPath);

  // 3. Global AGENTS.md instructions
  const agentsPath = join(codexDir, "AGENTS.md");
  upsertMarkedMarkdown(agentsPath, SHARED_RULES_MD);
  touched.push(agentsPath);

  // 4. Global skill
  const skillPath = join(codexDir, "skills", "ai-mem-workflow", "SKILL.md");
  mkdirSync(dirname(skillPath), { recursive: true });
  writeFileSync(skillPath, SHARED_SKILL_MD, "utf8");
  touched.push(skillPath);

  return touched;
}

/**
 * Wires Claude Code's global settings so hooks, MCP, rules, and skill work even without --plugin-dir:
 *  - ~/.claude/settings.json -> hooks (merged cleanly without clobbering existing hooks)
 *  - ~/.claude.json          -> mcpServers["ai-mem"] (if ~/.claude.json exists)
 *  - ~/.claude/CLAUDE.md     -> Shared rules (idempotent marked block)
 *  - ~/.claude/skills/ai-mem-workflow/SKILL.md
 */
export function wireClaudeGlobalConfig(binaryCmd: string, home = homedir()): string[] {
  const claudeDir = join(home, ".claude");
  const touched: string[] = [];

  // 1. Merge hooks into ~/.claude/settings.json
  const settingsPath = join(claudeDir, "settings.json");
  const claudeHooks: Record<string, HookGroup[]> = {
    SessionStart: [{ hooks: [{ type: "command", command: `${binaryCmd} hook claude-code SessionStart`, timeout: 5 }] }],
    UserPromptSubmit: [{ hooks: [{ type: "command", command: `${binaryCmd} hook claude-code UserPromptSubmit`, timeout: 5 }] }],
    PostToolUse: [{ matcher: "*", hooks: [{ type: "command", command: `${binaryCmd} hook claude-code PostToolUse`, timeout: 5 }] }],
    Stop: [{ hooks: [{ type: "command", command: `${binaryCmd} hook claude-code Stop`, timeout: 5 }] }],
    SessionEnd: [{ hooks: [{ type: "command", command: `${binaryCmd} hook claude-code SessionEnd`, timeout: 5 }] }],
  };
  mergeHooksJson(settingsPath, claudeHooks, "hook claude-code");
  touched.push(settingsPath);

  // 2. Register user-scoped MCP server in ~/.claude.json (Claude Code's user MCP store)
  const claudeJsonPath = join(home, ".claude.json");
  if (existsSync(claudeJsonPath)) {
    try {
      const parsed = JSON.parse(readFileSync(claudeJsonPath, "utf8")) as {
        mcpServers?: Record<string, unknown>;
        [k: string]: unknown;
      };
      parsed.mcpServers = {
        ...(parsed.mcpServers ?? {}),
        "ai-mem": {
          type: "stdio",
          command: binaryCmd,
          args: ["mcp"],
          env: { AI_MEM_HARNESS: "claude-code" },
        },
      };
      writeFileSync(claudeJsonPath, JSON.stringify(parsed, null, 2) + "\n", "utf8");
      touched.push(claudeJsonPath);
    } catch {
      // Leave untouched if non-JSON
    }
  }

  // 3. Global CLAUDE.md instructions
  const claudeMdPath = join(claudeDir, "CLAUDE.md");
  upsertMarkedMarkdown(claudeMdPath, SHARED_RULES_MD);
  touched.push(claudeMdPath);

  // 4. Global skill
  const skillPath = join(claudeDir, "skills", "ai-mem-workflow", "SKILL.md");
  mkdirSync(dirname(skillPath), { recursive: true });
  writeFileSync(skillPath, SHARED_SKILL_MD, "utf8");
  touched.push(skillPath);

  return touched;
}

/**
 * Wires Pi coding agent's global agent directory without clobbering existing AGENTS.md:
 *  - ~/.pi/agent/extensions/ai-mem.ts         -> Native extension (hooks + mem_* tools + /handoff, /mem)
 *  - ~/.pi/agent/AGENTS.md                    -> Shared progressive-disclosure rules (marked block)
 *  - ~/.pi/agent/skills/ai-mem-workflow/SKILL.md
 */
export function wirePiGlobalConfig(binaryCmd: string, home = homedir()): string[] {
  const piAgentDir = join(home, ".pi", "agent");
  const touched: string[] = [];

  // 1. Native TypeScript extension (auto-discovered by Pi)
  const extPath = join(piAgentDir, "extensions", "ai-mem.ts");
  mkdirSync(dirname(extPath), { recursive: true });
  writeFileSync(extPath, buildPiExtensionSource(binaryCmd), "utf8");
  touched.push(extPath);

  // 2. Global AGENTS.md instructions (non-destructive marked block)
  const agentsPath = join(piAgentDir, "AGENTS.md");
  upsertMarkedMarkdown(agentsPath, SHARED_RULES_MD);
  touched.push(agentsPath);

  // 3. Global skill
  const skillPath = join(piAgentDir, "skills", "ai-mem-workflow", "SKILL.md");
  mkdirSync(dirname(skillPath), { recursive: true });
  writeFileSync(skillPath, SHARED_SKILL_MD, "utf8");
  touched.push(skillPath);

  return touched;
}

function safeReadText(filePath: string): string {
  if (!existsSync(filePath)) return "";
  try {
    return readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

export function checkInstalledPlugins(home = homedir()): Array<{
  harness: HarnessName;
  dir: string;
  installed: boolean;
  hasHooks: boolean;
  hasMcp: boolean;
}> {
  const agyDir = getDefaultPluginDir("antigravity", home);
  const claudeDir = getDefaultPluginDir("claude-code", home);
  const codexDir = getDefaultPluginDir("codex-cli", home);
  const piDir = getDefaultPluginDir("pi", home);

  // Codex CLI reads ~/.codex/config.toml for MCP and ~/.codex/hooks.json for hooks
  const codexConfigPath = join(home, ".codex", "config.toml");
  const codexHooksPath = join(home, ".codex", "hooks.json");
  const codexHasMcp = /\[mcp_servers\.ai-mem\]/.test(safeReadText(codexConfigPath));
  const codexHasHooks = safeReadText(codexHooksPath).includes("hook codex-cli");

  // Claude Code reads ~/.claude/settings.json for hooks and ~/.claude.json for user MCP
  const claudeSettingsPath = join(home, ".claude", "settings.json");
  const claudeJsonPath = join(home, ".claude.json");
  const claudeHasHooks = safeReadText(claudeSettingsPath).includes("hook claude-code");
  const claudeHasMcp = safeReadText(claudeJsonPath).includes('"ai-mem"');

  // Pi auto-discovers ~/.pi/agent/extensions/ai-mem.ts (bundles hooks + native mem_* tools)
  const piExtPath = join(piDir, "extensions", "ai-mem.ts");
  const piExtText = safeReadText(piExtPath);
  const piHasHooks = piExtText.includes("session_start") && piExtText.includes("tool_result");
  const piHasTools = piExtText.includes("mem_handoff") && piExtText.includes("mem_search");

  return [
    {
      harness: "antigravity",
      dir: agyDir,
      installed: existsSync(agyDir),
      hasHooks: existsSync(join(agyDir, "hooks.json")),
      hasMcp: existsSync(join(agyDir, "mcp_config.json")),
    },
    {
      harness: "claude-code",
      dir: claudeDir,
      installed: existsSync(claudeDir) || claudeHasHooks || claudeHasMcp,
      hasHooks: claudeHasHooks,
      hasMcp: claudeHasMcp,
    },
    {
      harness: "codex-cli",
      dir: codexDir,
      installed: existsSync(codexDir) || codexHasHooks || codexHasMcp,
      hasHooks: codexHasHooks,
      hasMcp: codexHasMcp,
    },
    {
      harness: "pi",
      dir: piExtPath,
      installed: existsSync(piExtPath),
      hasHooks: piHasHooks,
      hasMcp: piHasTools,
    },
  ];
}
