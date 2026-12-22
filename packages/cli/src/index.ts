#!/usr/bin/env bun
import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import {
  AI_MEM_VERSION,
  buildDefaultExportFilename,
  disableAutoImport,
  ensureDataDir,
  exportProjectMemory,
  formatUpdateBannerLine,
  importClaudeCodeMemory,
  importClaudeMemDatabase,
  importExportFile,
  inspectExportFile,
  listExportHistory,
  loadConfig,
  MemoryStore,
  refreshUpdateCheck,
  resolveProjectInfo,
  writeDefaultConfigIfMissing,
  type HarnessName,
  type ObservationType,
} from "@ai-mem/core";
import { formatHookOutput, parseHarnessName, parseHookInput } from "@ai-mem/adapters";
import {
  detectAvailableCliSummarizers,
  dispatchHookEvent,
  isDaemonHealthy,
  startDaemon,
} from "@ai-mem/daemon";
import { createStreamableHttpMcpHandler, executeMcpTool, runStdioMcpServer } from "@ai-mem/mcp";
import {
  buildInstallTarget,
  checkInstalledPlugins,
  wireClaudeGlobalConfig,
  wireCodexGlobalConfig,
  wirePiGlobalConfig,
  writePluginBundle,
} from "./install.ts";
import {
  getLaunchAgentPath,
  installLaunchdService,
  uninstallLaunchdService,
} from "./service.ts";
import { performSelfUpdate } from "./updater.ts";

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
  // Hard recursion guard: internal summarizer subprocesses set AI_MEM_DISABLED=1
  if (process.env.AI_MEM_DISABLED === "1") {
    process.stdout.write("{}\n");
    return;
  }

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
      context?.rendered,
      context?.userBanner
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

async function cmdTool(args: string[]): Promise<void> {
  const toolName = args[0];
  if (!toolName) {
    console.error("Usage: ai-mem tool <mem_handoff|mem_search|mem_timeline|mem_get|mem_save>");
    process.exit(1);
  }
  let toolArgs: Record<string, unknown> = {};
  try {
    const rawText = await readStdinText();
    if (rawText) {
      const parsed = JSON.parse(rawText);
      if (parsed && typeof parsed === "object") {
        toolArgs = parsed as Record<string, unknown>;
      }
    }
  } catch {
    toolArgs = {};
  }

  const config = loadConfig();
  ensureDataDir(config);
  writeDefaultConfigIfMissing(config);
  const store = new MemoryStore(config.dbPath);
  try {
    const res = executeMcpTool(store, toolName, toolArgs);
    const outputText = res.content.map((c) => c.text).join("\n");
    process.stdout.write(outputText + "\n");
    if (res.isError) {
      process.exitCode = 1;
    }
  } finally {
    store.close();
  }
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
    (!hasFlag(args, "--claude") &&
      !hasFlag(args, "--codex") &&
      !hasFlag(args, "--agy") &&
      !hasFlag(args, "--pi"));

  const harnesses: HarnessName[] = [];
  if (installAll || hasFlag(args, "--agy")) harnesses.push("antigravity");
  if (installAll || hasFlag(args, "--claude")) harnesses.push("claude-code");
  if (installAll || hasFlag(args, "--codex")) harnesses.push("codex-cli");
  if (installAll || hasFlag(args, "--pi")) harnesses.push("pi");

  const config = loadConfig();
  writeDefaultConfigIfMissing(config);
  if (hasFlag(args, "--no-import")) disableAutoImport(config);

  for (const harness of harnesses) {
    const targetDir = outRoot ? resolve(outRoot, harness) : undefined;
    const target = buildInstallTarget(harness, binaryCmd, targetDir);
    let written: string[];
    if (!outRoot && harness === "pi") {
      // Non-destructively wires ~/.pi/agent/extensions/ai-mem.ts, AGENTS.md (marked block), and skill
      written = wirePiGlobalConfig(binaryCmd);
    } else {
      written = writePluginBundle(target.dir, target.files);
      if (!outRoot) {
        if (harness === "codex-cli") {
          wireCodexGlobalConfig(binaryCmd);
        } else if (harness === "claude-code") {
          wireClaudeGlobalConfig(binaryCmd);
        }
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
  const updateStatus = await refreshUpdateCheck({ homeDir: config.homeDir, timeoutMs: 2500 });
  const versionSummary = updateStatus.available && updateStatus.latestVersion
    ? `v${AI_MEM_VERSION} (⬆ v${updateStatus.latestVersion} available — run \`ai-mem update\`)`
    : updateStatus.latestVersion
    ? `v${AI_MEM_VERSION} (up to date)`
    : `v${AI_MEM_VERSION}`;

  console.log("ai-mem doctor");
  console.log("─────────────");
  console.log(`Version:       ${versionSummary}`);
  console.log(`Home dir:      ${config.homeDir}`);
  console.log(`Database:      ${config.dbPath} (WAL + FTS5 OK)`);
  console.log(`Daemon:        ${daemonRunning ? `RUNNING (http://${config.httpHost}:${config.httpPort})` : "STOPPED (hooks fall back to direct SQLite WAL)"}`);
  const cliSummarizers = detectAvailableCliSummarizers(config);
  const observerDetail =
    (config.observer.provider === "auto" || config.observer.provider === "cli") &&
    cliSummarizers.length > 0
      ? `${config.observer.provider} (subscription CLIs: ${cliSummarizers
          .map((c) => `${c.binaryName}[${c.model}]`)
          .join(", ")})`
      : config.observer.provider;
  console.log(`Observer:      ${observerDetail}`);
  console.log(
    `Memory stats:  ${stats.projects} projects, ${stats.sessions} sessions, ${stats.observations} observations, ${stats.handoffs} handoffs`
  );
  console.log("\nInstalled Harness Plugins:");
  for (const p of plugins) {
    const toolLabel = p.harness === "pi" ? "tools" : "mcp";
    const status = p.installed
      ? `INSTALLED (hooks:${p.hasHooks ? "ok" : "missing"}, ${toolLabel}:${p.hasMcp ? "ok" : "missing"})`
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

async function cmdImportClaudeCode(args: string[]): Promise<void> {
  const config = loadConfig();
  ensureDataDir(config);
  const store = new MemoryStore(config.dbPath);
  try {
    const res = importClaudeCodeMemory(store, getFlag(args, "--dir"));
    if (!res.found) {
      console.log(`No Claude Code directory found at ${res.sourceDir}`);
      return;
    }
    console.log(
      `Imported ${res.imported} and updated ${res.updated} memories across ${res.projectsDiscovered} project(s) from ${res.sourceDir} (${res.unchanged} unchanged).`
    );
  } finally {
    store.close();
  }
}

async function cmdExport(args: string[]): Promise<void> {
  const cwd = getFlag(args, "--cwd") || process.cwd();
  const projectArg = getFlag(args, "--project");
  const branch = getFlag(args, "--branch");
  const sinceLast = hasFlag(args, "--since-last");
  const outArg = getFlag(args, "--out") || getFlag(args, "-o");

  const config = loadConfig();
  ensureDataDir(config);
  const store = new MemoryStore(config.dbPath);
  try {
    let projectId: string;
    let projectName: string;

    if (projectArg) {
      const match = store
        .listProjects()
        .find((p) => p.id === projectArg || p.name.toLowerCase() === projectArg.toLowerCase());
      if (!match) {
        console.error(`Project not found: ${projectArg}`);
        process.exit(1);
      }
      projectId = match.id;
      projectName = match.name;
    } else {
      const proj = resolveProjectInfo(cwd, false);
      store.upsertProject(proj);
      projectId = proj.id;
      projectName = proj.name;
    }

    const prev = listExportHistory(store, projectId)[0];
    const nextSeq = (prev?.exportSequence ?? 0) + 1;
    const outputPath = resolve(outArg || buildDefaultExportFilename(projectName, nextSeq));

    const res = exportProjectMemory(store, {
      projectId,
      outputPath,
      gitBranch: branch,
      sinceLast,
    });

    const m = res.meta;
    console.log(`Exported ai-mem snapshot -> ${res.outputPath}`);
    console.log(`  Repository:      ${m.sourceProjectName}${m.gitBranch ? ` (branch: ${m.gitBranch})` : ""}`);
    console.log(`  Export version:  v${m.exportSequence} (ai-mem v${m.aiMemVersion}, schema v${m.schemaVersion})`);
    console.log(`  Exported at:     ${m.exportedAt}`);
    console.log(
      `  Covered range:   ${
        m.fromObservationId !== null && m.untilObservationId !== null
          ? `obs #${m.fromObservationId} -> #${m.untilObservationId}`
          : "no observations"
      }${m.untilTimestamp ? ` (through ${m.untilTimestamp})` : ""}`
    );
    console.log(`  Contents:        ${m.observationCount} observations, ${m.handoffCount} handoffs`);
  } finally {
    store.close();
  }
}

async function cmdImport(args: string[]): Promise<void> {
  const fileArg = args.find((a) => !a.startsWith("-"));
  if (!fileArg) {
    console.error(
      "Usage: ai-mem import <file.aimem.db> [--cwd <dir>] [--project <id|name>] [--inspect] [--yes]"
    );
    process.exit(1);
  }
  const filePath = resolve(fileArg);
  const inspectOnly = hasFlag(args, "--inspect");
  const autoYes = hasFlag(args, "--yes") || hasFlag(args, "-y");
  const cwd = getFlag(args, "--cwd") || process.cwd();
  const projectArg = getFlag(args, "--project");

  const preview = inspectExportFile(filePath);
  const m = preview.meta;

  console.log("ai-mem Export File Summary");
  console.log("──────────────────────────");
  console.log(`  File:            ${filePath}`);
  console.log(`  Source repo:     ${m.sourceProjectName}${m.sourceGitRemote ? ` (${m.sourceGitRemote})` : ""}`);
  console.log(`  Export version:  v${m.exportSequence} (ai-mem v${m.aiMemVersion}, schema v${m.schemaVersion})`);
  console.log(`  Exported at:     ${m.exportedAt}`);
  console.log(
    `  Covered range:   ${
      m.fromObservationId !== null && m.untilObservationId !== null
        ? `obs #${m.fromObservationId} -> #${m.untilObservationId}`
        : "no observations"
    }${m.untilTimestamp ? ` (through ${m.untilTimestamp})` : ""}`
  );
  console.log(`  Contents:        ${m.observationCount} observations, ${m.handoffCount} handoffs`);

  if (preview.observations.length > 0) {
    console.log("\n  Recent items in export:");
    for (const o of preview.observations.slice(0, 5)) {
      console.log(`    - [${o.harness}] (${o.type}) ${o.title}`);
    }
    if (preview.observations.length > 5) {
      console.log(`    ... and ${preview.observations.length - 5} more`);
    }
  }

  if (inspectOnly) {
    return;
  }

  const config = loadConfig();
  ensureDataDir(config);
  const store = new MemoryStore(config.dbPath);
  try {
    let targetLabel: string;
    let importOpts: { targetProjectId?: string; targetProject?: ReturnType<typeof resolveProjectInfo> };

    if (projectArg) {
      const match = store
        .listProjects()
        .find((p) => p.id === projectArg || p.name.toLowerCase() === projectArg.toLowerCase());
      if (!match) {
        console.error(`\nTarget project not found: ${projectArg}`);
        process.exit(1);
      }
      targetLabel = match.name;
      importOpts = { targetProjectId: match.id };
    } else {
      const targetProj = resolveProjectInfo(cwd, false);
      targetLabel = `${targetProj.name} (${targetProj.rootPath})`;
      importOpts = { targetProject: targetProj };
    }

    console.log(`\n  Target repo:     ${targetLabel}`);

    if (!autoYes) {
      if (!process.stdin.isTTY) {
        console.error(
          "\nImport aborted: confirmation required. Re-run interactively or pass --yes after inspecting."
        );
        process.exit(1);
      }
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      try {
        const answer = (
          await rl.question(
            `\nImport ${m.observationCount} observations & ${m.handoffCount} handoffs into "${targetLabel}"? [y/N] `
          )
        )
          .trim()
          .toLowerCase();
        if (answer !== "y" && answer !== "yes") {
          console.log("Import cancelled.");
          return;
        }
      } finally {
        rl.close();
      }
    }

    const res = importExportFile(store, filePath, importOpts);
    console.log(
      `\nImported ${res.importedObservations} observations and ${res.importedHandoffs} handoffs into ${res.targetProjectName} (${res.skippedDuplicates} duplicate observations, ${res.skippedHandoffs} handoffs skipped).`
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

async function cmdUpdate(args: string[]): Promise<void> {
  const config = loadConfig();
  ensureDataDir(config);
  const res = await performSelfUpdate(config, {
    checkOnly: hasFlag(args, "--check"),
    version: getFlag(args, "--version"),
    force: hasFlag(args, "--force"),
    yes: hasFlag(args, "--yes") || hasFlag(args, "-y"),
    binaryPath: getFlag(args, "--binary"),
    noRestart: hasFlag(args, "--no-restart"),
  });
  console.log(res.message);
}

function printHelp(): void {
  console.log(`ai-mem v${AI_MEM_VERSION} — Shared Cross-Harness Persistent Memory (Claude Code, Codex CLI, Antigravity CLI, Pi)

Commands:
  ai-mem hook <claude-code|codex-cli|antigravity|pi> [event]  Handle lifecycle hook stdin/stdout
  ai-mem mcp                                                  Start shared stdio MCP server
  ai-mem tool <mem_handoff|mem_search|mem_timeline|mem_get|mem_save>  Execute a memory tool via stdin JSON
  ai-mem daemon <start|run|stop|status>                       Manage local memory daemon + SSE viewer
  ai-mem service <install|uninstall|status> [--binary]        Manage macOS launchd auto-start agent
  ai-mem install [--all|--claude|--codex|--agy|--pi] [--binary] [--no-import]  Install native harness plugins
  ai-mem update [--check] [--yes] [--version vX.Y.Z] [--force]  Check for updates or self-update binary
  ai-mem export [--cwd <dir>] [--project <p>] [--since-last] [--out <file>]  Export repo memory to SQLite file
  ai-mem import <file.aimem.db> [--cwd <dir>] [--project <p>] [--inspect] [--yes]  Inspect & import shared memory
  ai-mem import-claude-mem [--db <path>]                      Migrate ~/.claude-mem/claude-mem.db
  ai-mem import-claude-code [--dir <path>]                    Import Claude Code memory files & CLAUDE.md
  ai-mem doctor                                               Inspect setup, DB, daemon, version & plugins
  ai-mem handoff [--cwd <dir>]                                Show live handoff context for repo
  ai-mem search <query> [--harness <h>] [--all]               Hybrid vector + FTS5 search
  ai-mem save --title "..." --narrative "..." [opts]          Pin a memory from the CLI
  ai-mem delete <id>                                          Delete an observation by ID
  ai-mem --version                                            Print installed ai-mem version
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
    case "tool":
      await cmdTool(rest);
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
    case "update":
      await cmdUpdate(rest);
      break;
    case "export":
      await cmdExport(rest);
      break;
    case "import":
      await cmdImport(rest);
      break;
    case "import-claude-mem":
      await cmdImportClaudeMem(rest);
      break;
    case "import-claude-code":
      await cmdImportClaudeCode(rest);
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
    case "-v":
    case "--version":
    case "version": {
      const config = loadConfig();
      const status = await refreshUpdateCheck({ homeDir: config.homeDir, timeoutMs: 2000 });
      console.log(`ai-mem v${AI_MEM_VERSION}`);
      const notice = formatUpdateBannerLine(status);
      if (notice) console.log(notice);
      break;
    }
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
