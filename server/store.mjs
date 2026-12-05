import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  cancelReservation,
  importReservations,
  issueMaterials,
} from "./reservations.ts";

export class WorkspaceError extends Error {
  constructor(status, message, workspace) {
    super(message);
    this.status = status;
    this.workspace = workspace;
  }
}

function snapshot(row) {
  if (!row) {
    return { revision: 0, reservation: null, journal: [] };
  }

  const journal = JSON.parse(row.journal).map(({ details, ...entry }) => ({ ...entry, ...details }));
  return { revision: row.revision, reservation: JSON.parse(row.reservation), journal };
}

function requireRevision(workspace, revision) {
  if (workspace.revision !== revision) {
    throw new WorkspaceError(409, "Данные уже изменились. Проверьте обновлённое состояние и повторите действие.", workspace);
  }
}

function findReservedRequest(workspace, requestId) {
  const request = workspace.reservation?.requests.find(({ id }) => id === requestId);
  if (!request) {
    throw new WorkspaceError(404, "Заявка не найдена.");
  }
  if (request.status !== "reserved") {
    const message = request.status === "issued"
      ? `Материалы по заявке «${requestId}» уже выданы.`
      : `У заявки «${requestId}» нет действующего резерва.`;
    throw new WorkspaceError(409, message, workspace);
  }
  return request;
}

export function createWorkspaceStore({ databasePath }) {
  if (databasePath !== ":memory:") {
    mkdirSync(dirname(resolve(databasePath)), { recursive: true });
  }
  const database = new DatabaseSync(databasePath);

  try {
    database.exec(`
      PRAGMA busy_timeout = 5000;
      PRAGMA foreign_keys = ON;
      PRAGMA journal_mode = WAL;

      CREATE TABLE IF NOT EXISTS datasets (
        id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 9007199254740991),
        reservation TEXT NOT NULL CHECK(json_valid(reservation))
      ) STRICT;

      CREATE TABLE IF NOT EXISTS current_workspace (
        singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
        revision INTEGER NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
        dataset_id INTEGER NOT NULL REFERENCES datasets(id)
      ) STRICT;

      CREATE TABLE IF NOT EXISTS journal (
        id INTEGER PRIMARY KEY CHECK(id BETWEEN 1 AND 9007199254740991),
        dataset_id INTEGER NOT NULL REFERENCES datasets(id),
        kind TEXT NOT NULL CHECK(kind IN ('imported', 'cancelled', 'issued')),
        occurred_at TEXT NOT NULL,
        details TEXT NOT NULL CHECK(json_valid(details))
      ) STRICT;

      CREATE INDEX IF NOT EXISTS journal_by_dataset ON journal(dataset_id, id DESC);
    `);
  } catch (error) {
    database.close();
    throw error;
  }

  // Read the active revision, stock and journal from a single SQLite snapshot.
  const selectCurrent = database.prepare(`
    SELECT workspace.revision, workspace.dataset_id, datasets.reservation,
      (
        SELECT json_group_array(json_object(
          'id', id, 'kind', kind, 'occurredAt', occurred_at, 'details', json(details)
        ) ORDER BY id DESC)
        FROM journal
        WHERE dataset_id = workspace.dataset_id
      ) AS journal
    FROM current_workspace AS workspace
    JOIN datasets ON datasets.id = workspace.dataset_id
    WHERE workspace.singleton = 1
  `);
  const insertDataset = database.prepare("INSERT INTO datasets (reservation) VALUES (?)");
  const updateDataset = database.prepare("UPDATE datasets SET reservation = ? WHERE id = ?");
  const activate = database.prepare(`
    INSERT INTO current_workspace (singleton, revision, dataset_id) VALUES (1, ?, ?)
    ON CONFLICT(singleton) DO UPDATE SET revision = excluded.revision, dataset_id = excluded.dataset_id
  `);
  const insertEvent = database.prepare(`
    INSERT INTO journal (dataset_id, kind, occurred_at, details) VALUES (?, ?, ?, ?)
  `);

  function read() {
    return snapshot(selectCurrent.get());
  }

  function appendEvent(datasetId, kind, details) {
    insertEvent.run(datasetId, kind, new Date().toISOString(), JSON.stringify(details));
  }

  function write(revision, update) {
    database.exec("BEGIN IMMEDIATE");
    try {
      const current = selectCurrent.get();
      const workspace = snapshot(current);
      requireRevision(workspace, revision);
      if (revision === Number.MAX_SAFE_INTEGER) {
        throw new WorkspaceError(503, "Хранилище исчерпало доступные номера версий.");
      }

      const { datasetId, newlyReserved } = update(current?.dataset_id, workspace);
      activate.run(revision + 1, datasetId);
      const next = read();
      database.exec("COMMIT");
      return { workspace: next, newlyReserved };
    } catch (error) {
      if (database.isTransaction) database.exec("ROLLBACK");
      throw error;
    }
  }

  function replace(jsonText, revision) {
    return write(revision, (_datasetId, _workspace) => {
      let reservation;
      try {
        reservation = importReservations(jsonText);
      } catch (error) {
        throw new WorkspaceError(400, error.message);
      }
      const { lastInsertRowid: datasetId } = insertDataset.run(JSON.stringify(reservation));
      appendEvent(datasetId, "imported", {
        requestCount: reservation.requests.length,
        materialCount: Object.keys(reservation.freeStock).length,
      });
      return { datasetId, newlyReserved: [] };
    });
  }

  function updateRequest(requestId, revision, kind) {
    return write(revision, (datasetId, workspace) => {
      const request = findReservedRequest(workspace, requestId);
      const result = kind === "cancelled"
        ? cancelReservation(workspace.reservation, requestId)
        : issueMaterials(workspace.reservation, requestId);
      const newlyReserved = result.newlyReserved ?? [];
      const details = { requestId, items: result.items ?? request.items };
      if (kind === "cancelled") details.newlyReserved = newlyReserved;
      updateDataset.run(JSON.stringify(result.state), datasetId);
      appendEvent(datasetId, kind, details);
      return { datasetId, newlyReserved };
    });
  }

  function previewCancellation(requestId, revision) {
    const workspace = read();
    requireRevision(workspace, revision);
    const request = findReservedRequest(workspace, requestId);
    const { state, newlyReserved } = cancelReservation(workspace.reservation, requestId);
    const reallocated = new Set(newlyReserved);
    const touched = new Set(Object.keys(request.items));
    for (const reserved of state.requests) {
      if (reallocated.has(reserved.id)) {
        for (const code of Object.keys(reserved.items)) touched.add(code);
      }
    }

    const stockChanges = [];
    for (const [code, before] of Object.entries(workspace.reservation.freeStock)) {
      const after = state.freeStock[code];
      if (before !== after || touched.has(code)) stockChanges.push({ code, before, after });
    }
    return { revision: workspace.revision, released: request.items, newlyReserved, stockChanges };
  }

  return {
    read,
    close: () => database.close(),
    replace,
    previewCancellation,
    cancel: (requestId, revision) => updateRequest(requestId, revision, "cancelled"),
    issue: (requestId, revision) => updateRequest(requestId, revision, "issued"),
  };
}
