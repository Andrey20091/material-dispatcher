import { serializeReservations } from "./reservations.ts";
import { WorkspaceError } from "./store.mjs";

const MAX_BODY_BYTES = 2 * 1024 * 1024;
const routes = new Map([
  ["/api/workspace", "GET"],
  ["/api/export", "GET"],
  ["/api/import", "POST"],
  ["/api/cancel-preview", "POST"],
  ["/api/cancel", "POST"],
  ["/api/issue", "POST"],
]);

function writeJson(response, status, value, headers = {}) {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...headers,
  });
  response.end(typeof value === "string" ? value : JSON.stringify(value));
}

function readRevision(request, required) {
  const header = request.headers["if-match"];
  if (header === undefined) {
    if (!required) return undefined;
    throw new WorkspaceError(428, "Обновите данные перед выполнением действия.");
  }
  const match = /^"(0|[1-9]\d*)"$/u.exec(header);
  const revision = match && Number(match[1]);
  if (!Number.isSafeInteger(revision)) {
    throw new WorkspaceError(400, "Неверный номер версии данных.");
  }
  return revision;
}

async function readJsonBody(request) {
  const type = request.headers["content-type"]?.split(";")[0].trim().toLowerCase();
  if (type !== "application/json") {
    throw new WorkspaceError(415, "Ожидается тело запроса в формате JSON.");
  }

  const tooLarge = () => new WorkspaceError(413, "Файл слишком большой. Максимальный размер — 2 МиБ.");
  if (Number(request.headers["content-length"]) > MAX_BODY_BYTES) {
    throw tooLarge();
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    bytes += chunk.length;
    if (bytes > MAX_BODY_BYTES) throw tooLarge();
    chunks.push(chunk);
  }

  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes));
  } catch {
    throw new WorkspaceError(400, "Сохраните файл в кодировке UTF-8 и загрузите снова.");
  }
}

function readRequestId(text) {
  let value;
  try {
    value = JSON.parse(text);
  } catch {
    throw new WorkspaceError(400, "Запрос содержит некорректный JSON.");
  }
  if (typeof value?.requestId !== "string" || !value.requestId.trim()) {
    throw new WorkspaceError(400, "Укажите номер заявки.");
  }
  return value.requestId;
}

export function createApiHandler(store) {
  return async (request, response, next) => {
    const path = request.url.split("?", 1)[0];
    if (path !== "/api" && !path.startsWith("/api/")) {
      if (next) return next();
      return writeJson(response, 404, { message: "Страница не найдена." });
    }

    try {
      const method = routes.get(path);
      if (!method) {
        throw new WorkspaceError(404, "Адрес API не найден.");
      }
      if (request.method !== method) {
        return writeJson(response, 405, { message: "Метод запроса не поддерживается." }, { Allow: method });
      }

      if (path === "/api/workspace") {
        const workspace = store.read();
        return writeJson(response, 200, workspace, { ETag: `"${workspace.revision}"` });
      }
      if (path === "/api/export") {
        const revision = readRevision(request, false);
        const workspace = store.read();
        if (revision !== undefined && revision !== workspace.revision) {
          throw new WorkspaceError(409, "Данные уже изменились. Скачайте обновлённый результат.", workspace);
        }
        if (!workspace.reservation) {
          throw new WorkspaceError(404, "Сначала загрузите заявки и остатки.");
        }
        const filename = encodeURIComponent("результат-резервирования.json");
        return writeJson(response, 200, serializeReservations(workspace.reservation), {
          "Content-Disposition": `attachment; filename="material-reservations.json"; filename*=UTF-8''${filename}`,
        });
      }

      const revision = readRevision(request, true);
      const text = await readJsonBody(request);
      if (path === "/api/import") {
        return writeJson(response, 201, store.replace(text, revision));
      }
      const requestId = readRequestId(text);
      if (path === "/api/cancel-preview") {
        return writeJson(response, 200, store.previewCancellation(requestId, revision));
      }
      const result = path === "/api/cancel" ? store.cancel(requestId, revision) : store.issue(requestId, revision);
      return writeJson(response, 200, result);
    } catch (error) {
      request.resume();
      if (response.destroyed || response.headersSent) return;
      if (error instanceof WorkspaceError) {
        return writeJson(response, error.status, { message: error.message, workspace: error.workspace });
      }
      console.error("API request failed:", error);
      return writeJson(response, 500, { message: "Ошибка хранилища. Повторите попытку." });
    }
  };
}
