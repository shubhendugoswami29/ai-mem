import { MemoryStore, type AiMemConfig } from "@ai-mem/core";
import { AI_MEM_TOOLS, executeMcpTool } from "./tools.ts";

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

const SERVER_INFO = {
  name: "ai-mem",
  version: "0.1.0",
};

export function handleJsonRpcRequest(
  store: MemoryStore,
  req: JsonRpcRequest
): JsonRpcResponse | null {
  const id = req.id ?? null;

  // Notifications have no id and expect no response
  if (req.id === undefined) {
    return null;
  }

  switch (req.method) {
    case "initialize": {
      const requestedVersion =
        typeof req.params?.protocolVersion === "string"
          ? req.params.protocolVersion
          : "2024-11-05";
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: requestedVersion,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: SERVER_INFO,
          instructions:
            "ai-mem provides shared persistent memory across Claude Code, OpenAI Codex CLI, and Antigravity CLI. Follow 3-layer progressive disclosure: call mem_handoff or mem_search first, then mem_timeline, then mem_get only for needed IDs. Call mem_save to pin major decisions or gotchas.",
        },
      };
    }

    case "ping":
      return { jsonrpc: "2.0", id, result: {} };

    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: {
          tools: AI_MEM_TOOLS,
        },
      };

    case "tools/call": {
      const params = req.params ?? {};
      const toolName = String(params.name ?? "");
      const toolArgs = (params.arguments ?? {}) as Record<string, unknown>;
      const result = executeMcpTool(store, toolName, toolArgs);
      return {
        jsonrpc: "2.0",
        id,
        result,
      };
    }

    default:
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32601,
          message: `Method not found: ${req.method}`,
        },
      };
  }
}

/**
 * Runs a stdio MCP server (newline-delimited JSON-RPC 2.0 over stdin/stdout).
 */
export async function runStdioMcpServer(config: AiMemConfig): Promise<void> {
  const store = new MemoryStore(config.dbPath);
  const decoder = new TextDecoder();
  let buffer = "";

  const writeResponse = (res: JsonRpcResponse) => {
    process.stdout.write(`${JSON.stringify(res)}\n`);
  };

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    try {
      const msg = JSON.parse(trimmed) as JsonRpcRequest;
      const response = handleJsonRpcRequest(store, msg);
      if (response) writeResponse(response);
    } catch (err) {
      writeResponse({
        jsonrpc: "2.0",
        id: null,
        error: {
          code: -32700,
          message: `Parse error: ${err instanceof Error ? err.message : String(err)}`,
        },
      });
    }
  };

  process.stdin.on("data", (chunk: Buffer) => {
    buffer += decoder.decode(chunk, { stream: true });
    let idx: number;
    while ((idx = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, idx);
      buffer = buffer.slice(idx + 1);
      processLine(line);
    }
  });

  await new Promise<void>((resolve) => {
    process.stdin.on("end", () => {
      if (buffer.trim()) processLine(buffer);
      store.close();
      resolve();
    });
  });
}

/**
 * Creates a Streamable HTTP MCP handler (`POST /mcp`) backed by a shared MemoryStore.
 */
export function createStreamableHttpMcpHandler(store: MemoryStore) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") {
      return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
        status: 405,
        headers: { "Content-Type": "application/json" },
      });
    }
    try {
      const body = (await req.json()) as JsonRpcRequest | JsonRpcRequest[];
      if (Array.isArray(body)) {
        const responses = body
          .map((item) => handleJsonRpcRequest(store, item))
          .filter((r): r is JsonRpcResponse => r !== null);
        return new Response(JSON.stringify(responses), {
          headers: { "Content-Type": "application/json" },
        });
      }
      const response = handleJsonRpcRequest(store, body);
      if (!response) {
        return new Response(null, { status: 202 });
      }
      return new Response(JSON.stringify(response), {
        headers: { "Content-Type": "application/json" },
      });
    } catch (err) {
      return new Response(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32700,
            message: err instanceof Error ? err.message : "Invalid JSON",
          },
        }),
        { status: 400, headers: { "Content-Type": "application/json" } }
      );
    }
  };
}
