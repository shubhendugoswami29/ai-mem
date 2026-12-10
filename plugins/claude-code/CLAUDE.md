# Shared Cross-Harness Memory (ai-mem)

You are connected to **ai-mem**, a persistent memory store shared across **Claude Code**, **OpenAI Codex CLI**, **Antigravity CLI**, and **Pi**.

## Progressive Disclosure Workflow
1. At the start of a task (especially after switching harnesses or branches), review the injected `<ai-mem-context>` or call `mem_handoff` to see the latest working state, blockers, and decisions from any harness.
2. When you need historical context, **always search progressively**:
   - **Layer 1:** Call `mem_search` with concise keywords or file filters to get lightweight index IDs.
   - **Layer 2:** Call `mem_timeline(anchor=<id>)` to inspect surrounding cross-harness activity.
   - **Layer 3:** Call `mem_get(ids=[...])` only for the specific IDs whose full details you need.
3. Call `mem_save` when you finalize an important architectural decision, uncover a non-obvious gotcha/root cause, or want to leave a clean handoff note before switching harnesses.
4. Never store secrets, API keys, or credentials in `mem_save`.
