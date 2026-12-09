import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";

const DEFAULT_IGNORED_BASENAMES = [
  /^\.env(\..+)?$/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /^id_rsa(\.pub)?$/i,
  /^id_ed25519(\.pub)?$/i,
  /credentials(\.json)?$/i,
  /^secrets?\.(ya?ml|json|toml)$/i,
];

const SECRET_PATTERNS: Array<{ pattern: RegExp; replacement: string }> = [
  // Explicit <private>...</private> blocks
  { pattern: /<private>[\s\S]*?<\/private>/gi, replacement: "[REDACTED:private]" },
  // PEM private key blocks
  {
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: "[REDACTED:private-key]",
  },
  // OpenAI / Anthropic / Stripe keys
  { pattern: /\bsk-(?:ant-|proj-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g, replacement: "[REDACTED:api-key]" },
  // Google API keys
  { pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g, replacement: "[REDACTED:google-key]" },
  // GitHub tokens
  { pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, replacement: "[REDACTED:github-token]" },
  // AWS Access Keys
  { pattern: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED:aws-key]" },
  // Slack tokens
  { pattern: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g, replacement: "[REDACTED:slack-token]" },
  // JWTs
  {
    pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replacement: "[REDACTED:jwt]",
  },
  // Authorization: Bearer <token>
  {
    pattern: /(Authorization\s*:\s*Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi,
    replacement: "$1[REDACTED:bearer]",
  },
  // Env-style secret assignments
  {
    pattern: /\b([A-Z0-9_]*(?:API_KEY|SECRET|TOKEN|PASSWORD|PASSWD|PRIVATE_KEY)[A-Z0-9_]*\s*[=:]\s*["']?)[^\s"'\n]{8,}(["']?)/g,
    replacement: "$1[REDACTED:env-secret]$2",
  },
];

export function redactText(input: string): string {
  if (!input) return input;
  let output = input;
  for (const { pattern, replacement } of SECRET_PATTERNS) {
    output = output.replace(pattern, replacement);
  }
  return output;
}

export function redactObject<T>(value: T): T {
  if (typeof value === "string") {
    return redactText(value) as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item)) as T;
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (/(secret|token|password|api[_-]?key|authorization)/i.test(k) && typeof v === "string") {
        out[k] = "[REDACTED:field]";
      } else {
        out[k] = redactObject(v);
      }
    }
    return out as T;
  }
  return value;
}

export function loadIgnorePatterns(rootPath: string): string[] {
  const ignoreFile = join(rootPath, ".aimemignore");
  if (!existsSync(ignoreFile)) return [];
  try {
    return readFileSync(ignoreFile, "utf8")
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("#"));
  } catch {
    return [];
  }
}

export function isIgnoredPath(filePath: string, rootPath?: string): boolean {
  if (!filePath) return false;
  const base = basename(filePath);
  for (const rx of DEFAULT_IGNORED_BASENAMES) {
    if (rx.test(base)) return true;
  }
  if (rootPath) {
    const custom = loadIgnorePatterns(rootPath);
    for (const pattern of custom) {
      if (pattern.endsWith("/")) {
        const prefix = pattern.slice(0, -1);
        if (filePath.includes(`/${prefix}/`) || filePath.startsWith(`${prefix}/`)) {
          return true;
        }
      } else if (pattern.startsWith("*.")) {
        if (filePath.endsWith(pattern.slice(1))) return true;
      } else if (filePath === pattern || base === pattern || filePath.includes(pattern)) {
        return true;
      }
    }
  }
  return false;
}

export function isSelfMemoryTool(toolName?: string): boolean {
  if (!toolName) return false;
  const lower = toolName.toLowerCase();
  return (
    lower.includes("ai-mem") ||
    lower.includes("ai_mem") ||
    /(^|[:_./-])mem_(handoff|search|timeline|get|save)$/.test(lower)
  );
}

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / 4));
}
