import { importClaudeCodeMemoryAsync, importClaudeMemDatabaseAsync } from "@ai-mem/core";
import type { MemoryEngine } from "./engine.ts";

export interface AutoImportSources {
  claudeMemPath?: string;
  claudeDir?: string;
  skipClaudeMem?: boolean;
}

/**
 * Imports memory that existed before ai-mem saw a session, then refreshes open viewers.
 * One source failing doesn't stop the other. Returns the number of memories added or updated.
 */
export async function runAutoImport(
  engine: MemoryEngine,
  signal?: AbortSignal,
  sources: AutoImportSources = {}
): Promise<number> {
  const { claudeMem, claudeCode } = engine.config.autoImport;

  const attempt = async (label: string, run: () => Promise<number>): Promise<number> => {
    if (signal?.aborted) return 0;
    try {
      const changed = await run();
      if (changed > 0) {
        console.log(`[ai-memd] imported ${changed} memories from ${label}`);
        engine.notifyRefresh();
      }
      return changed;
    } catch (err) {
      if (!signal?.aborted) console.error(`[ai-memd] ${label} import failed:`, err);
      return 0;
    }
  };

  let total = 0;
  if (claudeCode) {
    total += await attempt("Claude Code", async () => {
      const res = await importClaudeCodeMemoryAsync(engine.store, sources.claudeDir, signal);
      return res.imported + res.updated;
    });
  }
  if (claudeMem && !sources.skipClaudeMem) {
    total += await attempt("claude-mem", async () => {
      const res = await importClaudeMemDatabaseAsync(engine.store, sources.claudeMemPath, signal);
      return res.importedObservations;
    });
  }
  return total;
}
