import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { createApiHandler } from "./http.mjs";
import { getDatabasePath } from "./local-config.mjs";
import { createWorkspaceStore } from "./store.mjs";

const root = fileURLToPath(new URL("../dist/client/", import.meta.url));
const host = "127.0.0.1";
const port = Number(process.env.DISPATCHER_PORT ?? 4175);
const contentTypes = new Map([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".woff2", "font/woff2"],
  [".svg", "image/svg+xml"],
  [".ico", "image/x-icon"],
]);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error("Укажите порт от 1 до 65535 в DISPATCHER_PORT.");
}

function finish(response, status, message, headers = {}) {
  response.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", ...headers });
  response.end(message);
}

async function serveClient(request, response) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return finish(response, 405, "Метод запроса не поддерживается.", { Allow: "GET, HEAD" });
  }
  let pathname;
  try {
    pathname = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  } catch {
    return finish(response, 400, "Неверный адрес.");
  }
  const file = resolve(root, pathname === "/" ? "index.html" : "." + pathname);
  const local = relative(root, file);
  const type = contentTypes.get(extname(file));
  if (!type || local === ".." || local.startsWith(".." + sep) || isAbsolute(local)) {
    return finish(response, 404, "Страница не найдена.");
  }
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      return finish(response, 404, "Страница не найдена.");
    }
    throw error;
  }
  response.writeHead(200, {
    "Content-Type": type,
    "Content-Length": bytes.length,
    "Cache-Control": local.startsWith("assets" + sep) ? "public, max-age=31536000, immutable" : "no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(request.method === "HEAD" ? undefined : bytes);
}

await readFile(resolve(root, "index.html"));
const store = createWorkspaceStore({ databasePath: getDatabasePath() });
const api = createApiHandler(store);
const server = createServer((request, response) => {
  api(request, response, () => serveClient(request, response)).catch((error) => {
    console.error("Could not serve request:", error);
    if (!response.headersSent && !response.destroyed) finish(response, 500, "Ошибка сервера.");
    else response.destroy();
  });
});
server.once("close", () => store.close());
server.on("error", (error) => {
  console.error(error.code === "EADDRINUSE" ? "Порт " + port + " уже занят." : error);
  server.close();
  process.exitCode = 1;
});
for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => server.close());
server.listen(port, host, () => console.log("Приложение доступно по адресу http://" + host + ":" + port + "/"));
