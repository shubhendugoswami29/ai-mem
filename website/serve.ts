import { existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir);
const PORT = Number(process.env.DOCS_PORT || 4173);
const HOST = process.env.DOCS_HOST || "127.0.0.1";

const MIME: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const server = Bun.serve({
  hostname: HOST,
  port: PORT,
  fetch(req) {
    const url = new URL(req.url);
    const reqPath = url.pathname === "/" ? "/index.html" : url.pathname;
    const target = resolve(ROOT, `.${reqPath}`);

    // Prevent path traversal outside website/
    if (!target.startsWith(ROOT) || !existsSync(target)) {
      return new Response("Not Found", { status: 404 });
    }

    const mime = MIME[extname(target)] || "application/octet-stream";
    return new Response(Bun.file(target), {
      headers: { "Content-Type": mime },
    });
  },
});

console.log(`ai-mem docs website running at http://${HOST}:${server.port}`);
