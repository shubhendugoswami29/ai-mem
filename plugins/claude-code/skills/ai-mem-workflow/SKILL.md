---
name: ai-mem-workflow
description: Use shared cross-harness memory (Claude Code, OpenAI Codex CLI, Antigravity CLI, Pi) via 3-layer progressive disclosure and live handoff cards.
---

# Cross-Harness Memory Workflow

Use the `ai-mem` memory tools whenever resuming work from another harness, investigating past decisions, or pinning critical findings:

1. **Check Active Handoff (`mem_handoff`)**: Pull the current branch's goal, completed work, open blockers, active decisions, and recently touched files.
2. **Search Index First (`mem_search`)**: Query by keyword, file path, harness, or observation type to get compact IDs (~50-80 tokens/result).
3. **Inspect Surrounding Context (`mem_timeline`)**: Anchor on a promising observation ID to view sequential events across Claude Code, Codex CLI, Antigravity, and Pi.
4. **Expand Selectively (`mem_get`)**: Fetch full narratives and facts only for the 1-3 IDs you actually need.
5. **Pin Durable Knowledge (`mem_save`)**: Save architectural decisions, root causes, conventions, or explicit handoff checkpoints so the next harness picks up effortlessly.
