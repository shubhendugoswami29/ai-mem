#!/usr/bin/env bun
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import {
  ensureDataDir,
  loadConfig,
  MemoryStore,
  resolveProjectInfo,
  writeDefaultConfigIfMissing,
  type HarnessName,
  type ObservationType,
} from "@ai-mem/core";
import { formatHookOutput, parseHarnessName, parseHookInput } from "@ai-mem/adapters";
import { dispatchHookEvent, isDaemonHealthy, startDaemon } from "@ai-mem/daemon";
import { createStreamableHttpMcpHandler, runStdioMcpServer } from "@ai-mem/mcp";
import {
  buildInstallTarget,
  checkInstalledPlugins,
  wireClaudeGlobalConfig,
  wireCodexGlobalConfig,
  writePluginBundle,
} from "./install.ts";
import { importClaudeMemDatabase } from "./importer.ts";
import {
  getLaunchAgentPath,
  installLaunchdService,
  uninstallLaunchdService,
} from "./service.ts";

async function readStdinText(): Promise<string> {
  if (process.stdin.isTTY) return "";
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8").trim();
}

function getFlag(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx >= 0 && idx + 1 < args.length) return args[idx + 1];
  return undefined;
}

function hasFlag(args: string[], flag: string): boolean {
  return args.includes(flag);
}

async function cmdHook(args: string[]): Promise<void> {
  const harnessArg = args[0] || getFlag(args, "--harness");
  const eventHint = args[1] && !args[1].startsWith("--") ? args[1] : getFlag(args, "--event");

  if (!harnessArg) {
    process.stdout.write("{}\n");
    return;
  }

  let harness: HarnessName;
  try {
    harness = parseHarnessName(harnessArg);
  } catch {
    process.stdout.write("{}\n");
    return;
  }

  let rawPayload: unknown = {};
  try {
    const rawText = await readStdinText();
    if (rawText) {
      rawPayload = JSON.parse(rawText);
    }
  } catch {
    // Always fail open so hooks never block a CLI harness
    process.stdout.write(JSON.stringify(formatHookOutput(harness, eventHint || "")) + "\n");
    return;
  }

  const { event, rawEventName } = parseHookInput(harness, rawPayload, eventHint);
  if (!event) {
    process.stdout.write(JSON.stringify(formatHookOutput(harness, rawEventName)) + "\n");
    return;
  }

  try {
    const config = loadConfig();
    const { context } = await dispatchHookEvent(config, event);
    const output = formatHookOutput(
      harness,
      rawEventName,
      event.eventType === "session.start" ? context?.rendered : undefined,
      event.eventType === "session.start" ? context?.userBanner : undefined
    );
    process.stdout.write(JSON.stringify(output) + "\n");
  } catch {
    // Fail open on any runtime error
    process.stdout.write(JSON.stringify(formatHookOutput(harness, rawEventName)) + "\n");
  }
}

async function cmdMcp(): Promise<void> {
  const config = loadConfig();
  ensureDataDir(config);
  writeDefaultConfigIfMissing(config);
  await runStdioMcpServer(config);
}

async function cmdDaemon(args: string[]): Promise<void> {
  const action = args[0] || "start";
  const config = loadConfig();
  ensureDataDir(config);

  if (action === "status") {
    const healthy = await isDaemonHealthy(config);
    console.log(
      JSON.stringify(
        {
          running: healthy,
          socketPath: config.socketPath,
          viewerUrl: `http://${config.httpHost}:${config.httpPort}`,
          dbPath: config.dbPath,
        },
        null,
        2
      )
    );
    return;
  }

  if (action === "stop") {
    if (existsSync(config.pidPath)) {
      const pid = Number(readFileSync(config.pidPath, "utf8").trim());
      if (Number.isFinite(pid) && pid > 0) {
        try {
          process.kill(pid, "SIGTERM");
          console.log(`Stopped ai-memd (PID ${pid}).`);
        } catch {
          console.log(`Process ${pid} not running; cleaning up stale PID file.`);
        }
      }
      try {
        unlinkSync(config.pidPath);
      } catch {
        // ignore
      }
    } else {
      console.log("ai-memd is not running.");
    }
    return;
  }

  if (action === "start" || action === "run") {
    if (await isDaemonHealthy(config)) {
      console.log(`ai-memd is already running at http://${config.httpHost}:${config.httpPort}`);
      return;
    }

    const foreground = action === "run" || hasFlag(args, "--foreground") || hasFlag(args, "-f");
    if (!foreground) {
      const execPath = process.execPath;
      const isCompiled = !execPath.endsWith("/bun") && !execPath.endsWith("\\bun.exe");
      const spawnArgs = isCompiled
        ? [execPath, "daemon", "run"]
        : [execPath, "run", process.argv[1]!, "daemon", "run"];

      const child = Bun.spawn(spawnArgs, {
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
        detached: true,
      });
      child.unref();

      // Wait briefly for health check
      for (let i = 0; i < 15; i++) {
        await Bun.sleep(100);
        if (await isDaemonHealthy(config)) {
          console.log(
            `Started ai-memd in background (Viewer: http://${config.httpHost}:${config.httpPort})`
          );
          return;
        }
      }
      console.log("Launched ai-memd in background.");
      return;
    }

    const storeForMcp = new MemoryStore(config.dbPath);
    const mcpHandler = createStreamableHttpMcpHandler(storeForMcp);
    const handle = startDaemon(config, { mcpPostHandler: mcpHandler });

    console.error(
      `[ai-memd] listening on unix://${config.socketPath} and http://${config.httpHost}:${config.httpPort}`
    );

    const shutdown = () => {
      handle.stop();
      storeForMcp.close();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);

    // Keep process alive
    await new Promise(() => {});
  }
}

async function cmdInstall(args: string[]): Promise<void> {
  const binaryCmd = getFlag(args, "--binary") || "ai-mem";
  const outRoot = getFlag(args, "--out-dir");
  const installAll =
    hasFlag(args, "--all") ||
    (!hasFlag(args, "--claude") && !hasFlag(args, "--codex") && !hasFlag(args, "--agy"));

  const harnesses: HarnessName[] = [];
  if (installAll || hasFlag(args, "--agy")) harnesses.push("antigravity");
  if (installAll || hasFlag(args, "--claude")) harnesses.push("claude-code");
  if (installAll || hasFlag(args, "--codex")) harnesses.push("codex-cli");

  const config = loadConfig();
  writeDefaultConfigIfMissing(config);

  for (const harness of harnesses) {
    const targetDir = outRoot ? resolve(outRoot, harness) : undefined;
    const target = buildInstallTarget(harness, binaryCmd, targetDir);
    const written = writePluginBundle(target.dir, target.files);
    if (!outRoot) {
      if (harness === "codex-cli") {
        wireCodexGlobalConfig(binaryCmd);
      } else if (harness === "claude-code") {
        wireClaudeGlobalConfig(binaryCmd);
      }
    }
    console.log(`\nInstalled ${harness} plugin -> ${target.dir} (${written.length} files)`);
    for (const note of target.notes) {
      console.log(`  - ${note}`);
    }
  }
}

async function cmdDoctor(): Promise<void> {
  const config = loadConfig();
  ensureDataDir(config);
  const daemonRunning = await isDaemonHealthy(config);
  const store = new MemoryStore(config.dbPath);
  const stats = store.getStats();
  store.close();
  const plugins = checkInstalledPlugins();

  console.log("ai-mem doctor");
  console.log("─────────────");
  console.log(`Home dir:      ${config.homeDir}`);
  console.log(`Database:      ${config.dbPath} (WAL + FTS5 OK)`);
  console.log(`Daemon:        ${daemonRunning ? `RUNNING (http://${config.httpHost}:${config.httpPort})` : "STOPPED (hooks fall back to direct SQLite WAL)"}`);
  console.log(`Observer:      ${config.observer.provider}`);
  console.log(
    `Memory stats:  ${stats.projects} projects, ${stats.sessions} sessions, ${stats.observations} observations, ${stats.handoffs} handoffs`
  );
  console.log("\nInstalled Harness Plugins:");
  for (const p of plugins) {
    const status = p.installed
      ? `INSTALLED (hooks:${p.hasHooks ? "ok" : "missing"}, mcp:${p.hasMcp ? "ok" : "missing"})`
      : "NOT INSTALLED";
    console.log(`  - ${p.harness.padEnd(12)} ${status} -> ${p.dir}`);
  }
}

async function cmdHandoff(args: string[]): Promise<void> {
  const cwd = getFlag(args, "--cwd") || process.cwd();
  const config = loadConfig();
  const store = new MemoryStore(config.dbPath);
  try {
    const project = resolveProjectInfo(cwd, true);
    const bundle = store.buildContextBundle(project, config.handoff.recentObservationsLimit);
    if (!bundle.rendered) {
      console.log(`No handoff or observations found for ${project.name} (${project.gitBranch}).`);
    } else {
      console.log(bundle.rendered);
    }
  } finally {
    store.close();
  }
}

async function cmdSearch(args: string[]): Promise<void> {
  const query = args.filter((a) => !a.startsWith("--")).join(" ").trim();
  const cwd = getFlag(args, "--cwd") || process.cwd();
  const harness = getFlag(args, "--harness") as HarnessName | undefined;
  const allProjects = hasFlag(args, "--all");
  const config = loadConfig();
  const store = new MemoryStore(config.dbPath);
  try {
    const project = allProjects ? null : resolveProjectInfo(cwd, false);
    const rows = store.searchObservations({
      query: query || undefined,
      projectId: project?.id,
      harness,
      limit: Number(getFlag(args, "--limit") || 15),
    });
    if (rows.length === 0) {
      console.log("No matching observations.");
      return;
    }
    for (const r of rows) {
      console.log(`#${r.id} [${r.harness}] (${r.type}) [${r.gitBranch}] ${r.title}`);
    }
  } finally {
    store.close();
  }
}

async function cmdSave(args: string[]): Promise<void> {
  const title = getFlag(args, "--title") || "";
  const narrative = getFlag(args, "--narrative") || "";
  if (!title || !narrative) {
    console.error('Usage: ai-mem save --title "..." --narrative "..." [--type decision] [--harness antigravity] [--files a.ts,b.ts]');
    process.exit(1);
  }
  const cwd = getFlag(args, "--cwd") || process.cwd();
  const type = (getFlag(args, "--type") || "note") as ObservationType;
  const harness = parseHarnessName(getFlag(args, "--harness") || "antigravity");
  const filesRaw = getFlag(args, "--files");
  const files = filesRaw
    ? filesRaw
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean)
        .map((filePath) => ({ filePath, action: "modified" as const }))
    : [];

  const config = loadConfig();
  const store = new MemoryStore(config.dbPath);
  try {
    const project = resolveProjectInfo(cwd, false);
    store.upsertProject(project);
    const obs = store.createObservation({
      projectId: project.id,
      harness,
      gitBranch: project.gitBranch,
      type,
      title,
      narrative,
      files,
    });
    console.log(`Saved observation #${obs.id} (${obs.type}) for ${project.name} [${project.gitBranch}]`);
  } finally {
    store.close();
  }
}

async function cmdDelete(args: string[]): Promise<void> {
  const id = Number(args[0]);
  if (!Number.isFinite(id) || id <= 0) {
    console.error("Usage: ai-mem delete <observation-id>");
    process.exit(1);
  }
  const config = loadConfig();
  const store = new MemoryStore(config.dbPath);
  try {
    const deleted = store.deleteObservation(id);
    if (deleted) {
      console.log(`Deleted observation #${id}.`);
    } else {
      console.error(`Observation #${id} not found.`);
      process.exit(1);
    }
  } finally {
    store.close();
  }
}

async function cmdImportClaudeMem(args: string[]): Promise<void> {
  const dbPath = getFlag(args, "--db");
  const config = loadConfig();
  ensureDataDir(config);
  const store = new MemoryStore(config.dbPath);
  try {
    const res = importClaudeMemDatabase(store, dbPath);
    if (!res.found) {
      console.log(`No claude-mem database found at ${res.sourcePath}`);
      return;
    }
    console.log(
      `Imported ${res.importedObservations} observations across ${res.projectsDiscovered} project(s) from ${res.sourcePath} (${res.skippedDuplicates} duplicates skipped).`
    );
  } finally {
    store.close();
  }
}

async function cmdService(args: string[]): Promise<void> {
  const action = args[0] || "status";
  const config = loadConfig();
  ensureDataDir(config);

  if (action === "install") {
    const binaryPath = getFlag(args, "--binary") || process.execPath;
    const res = installLaunchdService(binaryPath, config);
    console.log(res.message);
    return;
  }

  if (action === "uninstall") {
    const res = uninstallLaunchdService();
    console.log(res.message);
    return;
  }

  const plistPath = getLaunchAgentPath();
  const running = await isDaemonHealthy(config);
  console.log(
    JSON.stringify(
      {
        installed: existsSync(plistPath),
        plistPath,
        daemonHealthy: running,
        viewerUrl: `http://${config.httpHost}:${config.httpPort}`,
      },
      null,
      2
    )
  );
}

function printHelp(): void {
  console.log(`ai-mem — Shared Cross-Harness Persistent Memory (Claude Code, Codex CLI, Antigravity CLI)

Commands:
  ai-mem hook <claude-code|codex-cli|antigravity> [event]   Handle lifecycle hook stdin/stdout
  ai-mem mcp                                                Start shared stdio MCP server
  ai-mem daemon <start|run|stop|status>                     Manage local memory daemon + SSE viewer
  ai-mem service <install|uninstall|status> [--binary]      Manage macOS launchd auto-start agent
  ai-mem install [--all|--claude|--codex|--agy] [--binary]  Install native harness plugins
  ai-mem import-claude-mem [--db <path>]                    Migrate ~/.claude-mem/claude-mem.db
  ai-mem doctor                                             Inspect setup, DB, daemon, and plugins
  ai-mem handoff [--cwd <dir>]                              Show live handoff context for repo
  ai-mem search <query> [--harness <h>] [--all]             Hybrid vector + FTS5 search
  ai-mem save --title "..." --narrative "..." [opts]        Pin a memory from the CLI
  ai-mem delete <id>                                        Delete an observation by ID
`);
}

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "hook":
      await cmdHook(rest);
      break;
    case "mcp":
      await cmdMcp();
      break;
    case "daemon":
      await cmdDaemon(rest);
      break;
    case "service":
      await cmdService(rest);
      break;
    case "install":
      await cmdInstall(rest);
      break;
    case "import-claude-mem":
      await cmdImportClaudeMem(rest);
      break;
    case "doctor":
      await cmdDoctor();
      break;
    case "handoff":
      await cmdHandoff(rest);
      break;
    case "search":
      await cmdSearch(rest);
      break;
    case "save":
      await cmdSave(rest);
      break;
    case "delete":
      await cmdDelete(rest);
      break;
    case "-h":
    case "--help":
    case undefined:
      printHelp();
      break;
    default:
      console.error(`Unknown command: ${command}\n`);
      printHelp();
      process.exit(1);
  }
}

await main();
