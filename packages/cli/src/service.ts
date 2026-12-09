import { existsSync, mkdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { AiMemConfig } from "@ai-mem/core";

export const LAUNCHD_LABEL = "com.ai-mem.daemon";

export function getLaunchAgentPath(home = homedir()): string {
  return join(home, "Library", "LaunchAgents", `${LAUNCHD_LABEL}.plist`);
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function renderLaunchdPlist(binaryPath: string, config: AiMemConfig): string {
  const stdoutLog = join(config.homeDir, "daemon.log");
  const stderrLog = join(config.homeDir, "daemon.err.log");
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(binaryPath)}</string>
    <string>daemon</string>
    <string>run</string>
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <true/>
  <key>EnvironmentVariables</key>
  <dict>
    <key>AI_MEM_HOME</key>
    <string>${escapeXml(config.homeDir)}</string>
    <key>PATH</key>
    <string>/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(stdoutLog)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(stderrLog)}</string>
</dict>
</plist>
`;
}

export function installLaunchdService(
  binaryPath: string,
  config: AiMemConfig,
  home = homedir()
): { plistPath: string; loaded: boolean; message: string } {
  const plistPath = getLaunchAgentPath(home);
  mkdirSync(dirname(plistPath), { recursive: true });
  writeFileSync(plistPath, renderLaunchdPlist(binaryPath, config), "utf8");

  if (process.platform !== "darwin") {
    return {
      plistPath,
      loaded: false,
      message: `Wrote plist to ${plistPath} (launchctl only runs on macOS).`,
    };
  }

  Bun.spawnSync(["launchctl", "unload", plistPath], { stdout: "pipe", stderr: "pipe" });
  const load = Bun.spawnSync(["launchctl", "load", "-w", plistPath], {
    stdout: "pipe",
    stderr: "pipe",
  });
  const ok = load.exitCode === 0;
  const err = new TextDecoder().decode(load.stderr).trim();
  return {
    plistPath,
    loaded: ok,
    message: ok
      ? `Installed and started launchd agent ${LAUNCHD_LABEL} (${plistPath})`
      : `Wrote ${plistPath}, but launchctl load returned: ${err || load.exitCode}`,
  };
}

export function uninstallLaunchdService(home = homedir()): { removed: boolean; message: string } {
  const plistPath = getLaunchAgentPath(home);
  if (!existsSync(plistPath)) {
    return { removed: false, message: `No LaunchAgent found at ${plistPath}` };
  }
  if (process.platform === "darwin") {
    Bun.spawnSync(["launchctl", "unload", "-w", plistPath], { stdout: "pipe", stderr: "pipe" });
  }
  unlinkSync(plistPath);
  return { removed: true, message: `Unloaded and removed ${plistPath}` };
}
