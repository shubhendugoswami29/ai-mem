export interface PluginBundleFiles {
  [relativePath: string]: string;
}

const SHARED_RULES_MD = `# Shared Cross-Harness Memory (ai-mem)

You are connected to **ai-mem**, a persistent memory store shared across **Claude Code**, **OpenAI Codex CLI**, and **Antigravity CLI**.

## Progressive Disclosure Workflow
1. At the start of a task (especially after switching harnesses or branches), review the injected \`<ai-mem-context>\` or call \`mem_handoff\` to see the latest working state, blockers, and decisions from any harness.
2. When you need historical context, **always search progressively**:
   - **Layer 1:** Call \`mem_search\` with concise keywords or file filters to get lightweight index IDs.
   - **Layer 2:** Call \`mem_timeline(anchor=<id>)\` to inspect surrounding cross-harness activity.
   - **Layer 3:** Call \`mem_get(ids=[...])\` only for the specific IDs whose full details you need.
3. Call \`mem_save\` when you finalize an important architectural decision, uncover a non-obvious gotcha/root cause, or want to leave a clean handoff note before switching harnesses.
4. Never store secrets, API keys, or credentials in \`mem_save\`.
`;

const SHARED_SKILL_MD = `---
name: ai-mem-workflow
description: Use shared cross-harness memory (Claude Code, OpenAI Codex CLI, Antigravity CLI) via 3-layer progressive disclosure and live handoff cards.
---

# Cross-Harness Memory Workflow

Use the \`ai-mem\` MCP tools whenever resuming work from another harness, investigating past decisions, or pinning critical findings:

1. **Check Active Handoff (\`mem_handoff\`)**: Pull the current branch's goal, completed work, open blockers, active decisions, and recently touched files.
2. **Search Index First (\`mem_search\`)**: Query by keyword, file path, harness, or observation type to get compact IDs (~50-80 tokens/result).
3. **Inspect Surrounding Context (\`mem_timeline\`)**: Anchor on a promising observation ID to view sequential events across Claude Code, Codex CLI, and Antigravity.
4. **Expand Selectively (\`mem_get\`)**: Fetch full narratives and facts only for the 1-3 IDs you actually need.
5. **Pin Durable Knowledge (\`mem_save\`)**: Save architectural decisions, root causes, conventions, or explicit handoff checkpoints so the next harness picks up effortlessly.
`;

export function buildAntigravityPluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    "plugin.json":
      JSON.stringify(
        {
          name: "ai-mem",
          displayName: "AI Memory (Cross-Harness)",
          description:
            "Shared persistent memory and live handoff cards across Antigravity CLI, Claude Code, and OpenAI Codex CLI.",
          version: "0.1.0",
          suggestedPrompts: [
            "Check the latest handoff from my previous session and continue",
            "Search shared memory for recent architectural decisions in this repo",
            "Save a handoff note summarizing current progress and blockers",
          ],
        },
        null,
        2
      ) + "\n",
    // Antigravity native plugins MUST place hooks.json at the plugin root with named top-level keys
    "hooks.json":
      JSON.stringify(
        {
          "ai-mem": {
            SessionStart: [
              {
                type: "command",
                command: `${binaryCmd} hook antigravity SessionStart`,
                timeout: 5,
              },
            ],
            PreInvocation: [
              {
                type: "command",
                command: `${binaryCmd} hook antigravity PreInvocation`,
                timeout: 5,
              },
            ],
            PostToolUse: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook antigravity PostToolUse`,
                    timeout: 5,
                  },
                ],
              },
            ],
            Stop: [
              {
                type: "command",
                command: `${binaryCmd} hook antigravity Stop`,
                timeout: 5,
              },
            ],
          },
        },
        null,
        2
      ) + "\n",
    "mcp_config.json":
      JSON.stringify(
        {
          mcpServers: {
            "ai-mem": {
              command: binaryCmd,
              args: ["mcp"],
              env: {
                AI_MEM_HARNESS: "antigravity",
              },
            },
          },
        },
        null,
        2
      ) + "\n",
    "rules/AGENTS.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}

export function buildClaudeCodePluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    ".claude-plugin/plugin.json":
      JSON.stringify(
        {
          name: "ai-mem",
          version: "0.1.0",
          description:
            "Shared persistent memory and live handoff cards across Claude Code, OpenAI Codex CLI, and Antigravity CLI.",
          hooks: "./hooks/hooks.json",
          mcpServers: "./.mcp.json",
        },
        null,
        2
      ) + "\n",
    "hooks/hooks.json":
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code SessionStart`,
                    timeout: 5,
                  },
                ],
              },
            ],
            UserPromptSubmit: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code UserPromptSubmit`,
                    timeout: 5,
                  },
                ],
              },
            ],
            PostToolUse: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code PostToolUse`,
                    timeout: 5,
                  },
                ],
              },
            ],
            Stop: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code Stop`,
                    timeout: 5,
                  },
                ],
              },
            ],
            SessionEnd: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook claude-code SessionEnd`,
                    timeout: 5,
                  },
                ],
              },
            ],
          },
        },
        null,
        2
      ) + "\n",
    ".mcp.json":
      JSON.stringify(
        {
          mcpServers: {
            "ai-mem": {
              command: binaryCmd,
              args: ["mcp"],
              env: {
                AI_MEM_HARNESS: "claude-code",
              },
            },
          },
        },
        null,
        2
      ) + "\n",
    "CLAUDE.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}

export function buildCodexCliPluginFiles(binaryCmd = "ai-mem"): PluginBundleFiles {
  return {
    ".codex-plugin/plugin.json":
      JSON.stringify(
        {
          name: "ai-mem",
          version: "0.1.0",
          description:
            "Shared persistent memory and live handoff cards across OpenAI Codex CLI, Claude Code, and Antigravity CLI.",
          hooks: "./hooks/hooks.json",
          mcp: "./mcp.json",
        },
        null,
        2
      ) + "\n",
    "hooks/hooks.json":
      JSON.stringify(
        {
          hooks: {
            SessionStart: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook codex-cli SessionStart`,
                  },
                ],
              },
            ],
            UserPromptSubmit: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook codex-cli UserPromptSubmit`,
                  },
                ],
              },
            ],
            PostToolUse: [
              {
                matcher: "*",
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook codex-cli PostToolUse`,
                  },
                ],
              },
            ],
            Stop: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook codex-cli Stop`,
                  },
                ],
              },
            ],
            SessionEnd: [
              {
                hooks: [
                  {
                    type: "command",
                    command: `${binaryCmd} hook codex-cli SessionEnd`,
                  },
                ],
              },
            ],
          },
        },
        null,
        2
      ) + "\n",
    "mcp.json":
      JSON.stringify(
        {
          mcpServers: {
            "ai-mem": {
              command: binaryCmd,
              args: ["mcp"],
              env: {
                AI_MEM_HARNESS: "codex-cli",
              },
            },
          },
        },
        null,
        2
      ) + "\n",
    "AGENTS.md": SHARED_RULES_MD,
    "skills/ai-mem-workflow/SKILL.md": SHARED_SKILL_MD,
  };
}
