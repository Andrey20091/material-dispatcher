function revisionHeaders(revision) {
  return { "If-Match": '"' + revision + '"' };
}

async function request(path, options) {
  let response;
  try {
    response = await fetch("/api/" + path, options);
  } catch (error) {
    if (error.name === "AbortError") throw error;
    throw new Error("Сервер недоступен. Проверьте запуск приложения и попробуйте снова.");
  }
  if (response.ok && response.headers.get("content-type")?.includes("application/json")) return response;

  const details = await response.json().catch(() => null);
  const error = new Error(details?.message ?? "Сервер не смог обработать запрос.");
  error.workspace = details?.workspace;
  throw error;
}

export async function fetchWorkspace(signal) {
  return (await request("workspace", { signal })).json();
}

export async function importWorkspace(file, revision) {
  return (await request("import", {
    method: "POST",
    headers: { ...revisionHeaders(revision), "Content-Type": "application/json" },
    body: file,
  })).json();
}

export async function changeReservation(action, requestId, revision) {
  return (await request(action, {
    method: "POST",
    headers: { ...revisionHeaders(revision), "Content-Type": "application/json" },
    body: JSON.stringify({ requestId }),
  })).json();
}

export async function previewCancellation(requestId, revision, signal) {
  return (await request("cancel-preview", {
    method: "POST",
    headers: { ...revisionHeaders(revision), "Content-Type": "application/json" },
    body: JSON.stringify({ requestId }),
    signal,
  })).json();
}

export async function downloadWorkspace(revision) {
  return (await request("export", { headers: revisionHeaders(revision) })).blob();
}
