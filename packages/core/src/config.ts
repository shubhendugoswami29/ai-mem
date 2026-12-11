import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { AiMemConfig, ObserverProviderName } from "./types.ts";

export function resolveHomeDir(): string {
  return process.env.AI_MEM_HOME || join(homedir(), ".ai-mem");
}

export function getDefaultConfig(homeDir = resolveHomeDir()): AiMemConfig {
  return {
    homeDir,
    dbPath: join(homeDir, "memory.db"),
    socketPath: join(homeDir, "ai-memd.sock"),
    inboxDir: join(homeDir, "inbox"),
    pidPath: join(homeDir, "ai-memd.pid"),
    httpHost: "127.0.0.1",
    httpPort: Number(process.env.AI_MEM_PORT || 37888),
    observer: {
      provider: (process.env.AI_MEM_OBSERVER_PROVIDER as ObserverProviderName) || "auto",
      model: process.env.AI_MEM_OBSERVER_MODEL || undefined,
      cliModels: {
        "claude-code": "claude-haiku-4-5",
        "codex-cli": "gpt-5.1-codex-mini",
        antigravity: "gemini-4-hydrogen-low",
        pi: "",
      },
      ollamaUrl: process.env.AI_MEM_OLLAMA_URL || "http://127.0.0.1:11434",
      batchWindowMs: 1500,
      maxRawRetentionDays: 7,
    },
    embeddings: {
      provider:
        (process.env.AI_MEM_EMBEDDINGS_PROVIDER as AiMemConfig["embeddings"]["provider"]) ||
        "local-hash",
      model: process.env.AI_MEM_EMBEDDINGS_MODEL || undefined,
    },
    handoff: {
      maxTokens: 450,
      includeGitStatus: true,
      recentObservationsLimit: 8,
    },
  };
}

export function ensureDataDir(config: AiMemConfig): void {
  mkdirSync(config.homeDir, { recursive: true });
  mkdirSync(config.inboxDir, { recursive: true });
}

interface ConfigFileShape {
  httpPort?: number;
  observer?: Partial<AiMemConfig["observer"]>;
  embeddings?: Partial<AiMemConfig["embeddings"]>;
  handoff?: Partial<AiMemConfig["handoff"]>;
}

export function loadConfig(homeDir = resolveHomeDir()): AiMemConfig {
  const defaults = getDefaultConfig(homeDir);
  const jsonConfigPath = join(homeDir, "config.json");

  if (!existsSync(jsonConfigPath)) {
    return defaults;
  }

  try {
    const raw = readFileSync(jsonConfigPath, "utf8");
    const parsed = JSON.parse(raw) as ConfigFileShape;
    return {
      ...defaults,
      httpPort: parsed.httpPort ?? defaults.httpPort,
      observer: {
        ...defaults.observer,
        ...(parsed.observer ?? {}),
        cliModels: {
          ...(defaults.observer.cliModels ?? {}),
          ...(parsed.observer?.cliModels ?? {}),
        },
      },
      embeddings: {
        ...defaults.embeddings,
        ...(parsed.embeddings ?? {}),
      },
      handoff: {
        ...defaults.handoff,
        ...(parsed.handoff ?? {}),
      },
    };
  } catch {
    return defaults;
  }
}

export function writeDefaultConfigIfMissing(config: AiMemConfig): void {
  ensureDataDir(config);
  const jsonConfigPath = join(config.homeDir, "config.json");
  if (!existsSync(jsonConfigPath)) {
    const template: ConfigFileShape = {
      httpPort: config.httpPort,
      observer: config.observer,
      embeddings: config.embeddings,
      handoff: config.handoff,
    };
    writeFileSync(jsonConfigPath, JSON.stringify(template, null, 2) + "\n", "utf8");
  }
}
