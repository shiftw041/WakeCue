import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize } from "node:path";

const root = normalize(join(import.meta.dirname, ".."));
const port = Number(process.env.WAKECUE_PORT || 4173);

const types = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".wasm": "application/wasm"
};

createServer((request, response) => {
  const pathname = decodeURIComponent(new URL(request.url, `http://${request.headers.host}`).pathname);
  const overlayAsset = new Set(["/overlay.css", "/overlay.js"]);
  const requested = pathname === "/"
    ? "/src/index.html"
    : pathname === "/overlay.html"
      ? "/src/overlay.html"
      : overlayAsset.has(pathname)
        ? `/src${pathname}`
      : pathname;
  const mediaPipePrefix = "/vendor/mediapipe/";
  const mediaPipeRoot = normalize(join(root, "node_modules", "@mediapipe", "tasks-vision"));
  const candidate = requested.startsWith(mediaPipePrefix)
    ? normalize(join(mediaPipeRoot, requested.slice(mediaPipePrefix.length)))
    : normalize(join(root, requested));
  const allowedRoot = requested.startsWith(mediaPipePrefix) ? mediaPipeRoot : root;

  if (!candidate.startsWith(allowedRoot) || !existsSync(candidate) || statSync(candidate).isDirectory()) {
    response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    response.end("Not found");
    return;
  }

  response.writeHead(200, {
    "Content-Type": types[extname(candidate)] || "application/octet-stream",
    "Cache-Control": "no-store"
  });
  createReadStream(candidate).pipe(response);
}).listen(port, "127.0.0.1", () => {
  process.stdout.write(`WakeCue Alpha: http://127.0.0.1:${port}\n`);
});
