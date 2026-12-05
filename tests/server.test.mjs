import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, readFile, rm, rmdir } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createApiHandler } from "../server/http.mjs";
import { createWorkspaceStore } from "../server/store.mjs";

const demo = await readFile(new URL("./fixtures/sample.input.json", import.meta.url), "utf8");
const [expectedBeforeCancel, expectedAfterCancel] = await Promise.all(
  ["expected_before_cancel.json", "expected_after_cancel_R101.json"].map(async (name) =>
    JSON.parse(await readFile(new URL("./fixtures/" + name, import.meta.url), "utf8"))),
);

async function createFixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "dispatcher-api-test-"));
  const databasePath = join(directory, "workspace.sqlite");
  const instances = [];

  t.after(async () => {
    try {
      await Promise.all(instances.map((instance) => instance.close()));
    } finally {
      await Promise.all(["", "-wal", "-shm", "-journal"].map((suffix) => rm(databasePath + suffix, { force: true })));
      await rmdir(directory);
    }
  });

  return {
    async open() {
      const store = createWorkspaceStore({ databasePath });
      const api = createApiHandler(store);
      const server = createServer((request, response) => {
        Promise.resolve(api(request, response, () => {
          response.writeHead(404);
          response.end();
        })).catch((error) => response.destroy(error));
      });

      try {
        server.listen(0, "127.0.0.1");
        await once(server, "listening");
      } catch (error) {
        store.close();
        throw error;
      }

      const origin = "http://127.0.0.1:" + server.address().port;
      let closing;
      const instance = {
        async request(path, { method = "GET", revision, body } = {}) {
          const headers = {};
          if (revision !== undefined) headers["If-Match"] = '"' + revision + '"';
          if (body !== undefined) headers["Content-Type"] = "application/json";
          const response = await fetch(origin + "/api/" + path, {
            method,
            headers,
            body,
            signal: AbortSignal.timeout(5_000),
          });
          assert.match(response.headers.get("content-type") ?? "", /^application\/json\b/iu);
          return { status: response.status, data: await response.json() };
        },

        close() {
          closing ??= new Promise((resolve, reject) => {
            server.close((error) => error ? reject(error) : resolve());
          }).finally(() => store.close());
          return closing;
        },
      };
      instances.push(instance);
      return instance;
    },
  };
}

async function loadDemo(api, revision = 0) {
  const response = await api.request("import", { method: "POST", revision, body: demo });
  assert.ok([200, 201].includes(response.status), JSON.stringify(response));
  assert.deepEqual(response.data.newlyReserved, []);
  return response.data.workspace;
}

function changeRequest(api, action, revision, requestId) {
  return api.request(action, { method: "POST", revision, body: JSON.stringify({ requestId }) });
}

function statuses(requests) {
  return Object.fromEntries(requests.map(({ id, status }) => [id, status]));
}

test("imports, reallocates, issues, and exports the dispatcher scenario through HTTP", async (t) => {
  const api = await (await createFixture(t)).open();
  assert.deepEqual(await api.request("workspace"), {
    status: 200,
    data: { revision: 0, reservation: null, journal: [] },
  });

  const imported = await loadDemo(api);
  assert.deepEqual(statuses(imported.reservation.requests), {
    R103: "reserved", R101: "reserved", R102: "waiting", R104: "reserved",
  });
  assert.deepEqual(imported.reservation.freeStock, { CORD: 2, ONT: 2, ADAPTER: 1 });
  assert.deepEqual(imported.reservation.requests.find(({ id }) => id === "R102").deficits, { CORD: 2, ONT: 2 });
  assert.equal(imported.journal.length, 1);
  const [upload] = imported.journal;
  assert.equal(upload.kind, "imported");
  assert.equal(upload.requestCount, 4);
  assert.equal(upload.materialCount, 3);
  assert.equal(new Date(upload.occurredAt).toISOString(), upload.occurredAt);

  assert.deepEqual(await api.request("export", { revision: imported.revision }), {
    status: 200,
    data: expectedBeforeCancel,
  });

  const cancellation = await changeRequest(api, "cancel", imported.revision, "R101");
  assert.equal(cancellation.status, 200);
  assert.deepEqual(cancellation.data.newlyReserved, ["R102"]);
  const cancelled = cancellation.data.workspace;
  assert.deepEqual(statuses(cancelled.reservation.requests), {
    R103: "reserved", R101: "cancelled", R102: "reserved", R104: "reserved",
  });
  assert.deepEqual(cancelled.reservation.freeStock, { CORD: 0, ONT: 1, ADAPTER: 0 });
  const [cancel] = cancelled.journal;
  assert.equal(cancel.kind, "cancelled");
  assert.equal(cancel.requestId, "R101");
  assert.deepEqual(cancel.newlyReserved, ["R102"]);

  assert.deepEqual(await api.request("export", { revision: cancelled.revision }), {
    status: 200,
    data: expectedAfterCancel,
  });

  const issuance = await changeRequest(api, "issue", cancelled.revision, "R102");
  assert.equal(issuance.status, 200);
  assert.deepEqual(issuance.data.newlyReserved, []);
  const issued = issuance.data.workspace;
  assert.equal(statuses(issued.reservation.requests).R102, "issued");
  assert.deepEqual(issued.reservation.freeStock, cancelled.reservation.freeStock);
  const [issue] = issued.journal;
  assert.equal(issue.kind, "issued");
  assert.equal(issue.requestId, "R102");
  assert.deepEqual(issue.items, { CORD: 4, ONT: 4, ADAPTER: 1 });
  assert.deepEqual(issued.journal.slice(1), cancelled.journal);

  assert.deepEqual(await api.request("export"), {
    status: 200,
    data: {
      ...expectedAfterCancel,
      requests: expectedAfterCancel.requests.map((request) => request.id === "R102"
        ? { ...request, status: "issued" }
        : request),
    },
  });
});

test("rejects unsuccessful imports without modifying the workspace or journal", async (t) => {
  const api = await (await createFixture(t)).open();
  const imported = await loadDemo(api);
  const invalidIdentifierMessage = /пробел|управляющ/iu;
  const oneRequest = (id = "R1", items = { A: 1 }, stock = { A: 1 }) =>
    JSON.stringify({ stock, requests: [{ id, priority: 1, items }] });
  const invalidFiles = [
    ["invalid JSON", "{"],
    ["unknown material", oneRequest("R1", { B: 1 })],
    ["invalid UTF-8", Buffer.from([0x7b, 0xff, 0x7d])],
    ["empty request items", oneRequest("R1", {})],
    ["leading space in request ID", oneRequest(" R1"), invalidIdentifierMessage],
    ["trailing space in request ID", oneRequest("R1 "), invalidIdentifierMessage],
    ["interior space in request ID", oneRequest("R 1"), invalidIdentifierMessage],
    ["nonbreaking space in request ID", oneRequest("R\u00a01"), invalidIdentifierMessage],
    ["escape character in request ID", oneRequest("R\u001b1"), invalidIdentifierMessage],
    ["space in an unrequested stock code", oneRequest("R1", { A: 1 }, { A: 1, "B B": 1 }), invalidIdentifierMessage],
    ["tab in a request's material code", oneRequest("R1", { "A\tB": 1 }), invalidIdentifierMessage],
  ];

  for (const [name, body, expectedMessage] of invalidFiles) {
    const response = await api.request("import", { method: "POST", revision: imported.revision, body });
    assert.equal(response.status, 400, name);
    assert.ok(response.data.message, name);
    if (expectedMessage) assert.match(response.data.message, expectedMessage, name);
    assert.deepEqual((await api.request("workspace")).data, imported, name);
  }
});

test("previews cancellation without changing the workspace and predicts the committed result", async (t) => {
  const api = await (await createFixture(t)).open();
  const imported = await loadDemo(api);
  const preview = await changeRequest(api, "cancel-preview", imported.revision, "R101");
  assert.deepEqual(preview, {
    status: 200,
    data: {
      revision: imported.revision,
      released: { CORD: 2, ONT: 3 },
      newlyReserved: ["R102"],
      stockChanges: [
        { code: "CORD", before: 2, after: 0 },
        { code: "ONT", before: 2, after: 1 },
        { code: "ADAPTER", before: 1, after: 0 },
      ],
    },
  });
  assert.deepEqual((await api.request("workspace")).data, imported);

  const cancellation = await changeRequest(api, "cancel", preview.data.revision, "R101");
  assert.equal(cancellation.status, 200);
  assert.deepEqual(cancellation.data.newlyReserved, preview.data.newlyReserved);
  assert.deepEqual(cancellation.data.workspace.journal[0].items, preview.data.released);
  for (const { code, after } of preview.data.stockChanges) {
    assert.equal(cancellation.data.workspace.reservation.freeStock[code], after);
  }
});

test("keeps touched stock with an unchanged total and omits untouched positions in stock order", async (t) => {
  const api = await (await createFixture(t)).open();
  const body = JSON.stringify({
    stock: { B: 1, UNTOUCHED: 2, A: 2 },
    requests: [
      { id: "R1", priority: 1, items: { A: 1, B: 1 } },
      { id: "R2", priority: 2, items: { A: 2, B: 1 } },
    ],
  });
  const imported = await api.request("import", { method: "POST", revision: 0, body });
  assert.equal(imported.status, 201);

  const preview = await changeRequest(api, "cancel-preview", imported.data.workspace.revision, "R1");
  assert.equal(preview.status, 200);
  assert.deepEqual(preview.data.stockChanges, [
    { code: "B", before: 0, after: 0 },
    { code: "A", before: 1, after: 0 },
  ]);
});

test("validates the preview version and requires an active reservation", async (t) => {
  const api = await (await createFixture(t)).open();
  const imported = await loadDemo(api);
  const issued = await changeRequest(api, "issue", imported.revision, "R104");
  assert.equal(issued.status, 200);
  const current = issued.data.workspace;

  const stale = await changeRequest(api, "cancel-preview", imported.revision, "R101");
  assert.equal(stale.status, 409);
  assert.deepEqual(stale.data.workspace, current);
  for (const requestId of ["R102", "R104"]) {
    const inactive = await changeRequest(api, "cancel-preview", current.revision, requestId);
    assert.equal(inactive.status, 409);
    assert.deepEqual(inactive.data.workspace, current);
  }
  assert.equal((await changeRequest(api, "cancel-preview", current.revision, "R999")).status, 404);
  assert.equal((await changeRequest(api, "cancel-preview", current.revision, "")).status, 400);
  assert.equal((await changeRequest(api, "cancel-preview", undefined, "R101")).status, 428);
  assert.deepEqual((await api.request("workspace")).data, current);
});

test("allows only one concurrent issuance to update the workspace and journal", async (t) => {
  const api = await (await createFixture(t)).open();
  const imported = await loadDemo(api);
  const responses = await Promise.all([
    changeRequest(api, "issue", imported.revision, "R101"),
    changeRequest(api, "issue", imported.revision, "R101"),
  ]);
  assert.deepEqual(responses.map(({ status }) => status).sort((a, b) => a - b), [200, 409]);

  const successful = responses.find(({ status }) => status === 200).data.workspace;
  const stale = responses.find(({ status }) => status === 409).data;
  assert.deepEqual(stale.workspace, successful);
  assert.ok(successful.revision > imported.revision);
  assert.equal(statuses(successful.reservation.requests).R101, "issued");
  assert.deepEqual(successful.reservation.freeStock, imported.reservation.freeStock);
  assert.deepEqual(successful.journal.map(({ kind }) => kind), ["issued", "imported"]);

  for (const action of ["cancel", "issue"]) {
    const repeated = await changeRequest(api, action, successful.revision, "R101");
    assert.equal(repeated.status, 409);
    assert.ok(repeated.data.message);
  }
  assert.deepEqual((await api.request("workspace")).data, successful);
});

test("restores reservations, issued quantities, revision, and journal after reopening SQLite", async (t) => {
  const fixture = await createFixture(t);
  const before = await fixture.open();
  const imported = await loadDemo(before);
  const issued = await changeRequest(before, "issue", imported.revision, "R104");
  assert.equal(issued.status, 200);
  const snapshot = issued.data.workspace;
  await before.close();

  const after = await fixture.open();
  assert.deepEqual(await after.request("workspace"), { status: 200, data: snapshot });
  const cancelled = await changeRequest(after, "cancel", snapshot.revision, "R101");
  assert.equal(cancelled.status, 200);
  assert.deepEqual(cancelled.data.newlyReserved, ["R102"]);
  assert.equal(statuses(cancelled.data.workspace.reservation.requests).R104, "issued");
  assert.deepEqual(cancelled.data.workspace.journal.slice(1), snapshot.journal);
});

test("requires a workspace revision and protects reused request IDs on reimport", async (t) => {
  const api = await (await createFixture(t)).open();
  const noRevision = await api.request("import", { method: "POST", body: demo });
  assert.equal(noRevision.status, 428);
  const imported = await loadDemo(api);
  const body = JSON.stringify({
    stock: { CORD: 10 },
    requests: [{ id: "R101", priority: 1, items: { CORD: 2 } }],
  });
  const reimport = await api.request("import", { method: "POST", revision: imported.revision, body });
  assert.ok([200, 201].includes(reimport.status), JSON.stringify(reimport));
  const fresh = reimport.data.workspace;
  assert.ok(fresh.revision > imported.revision);
  assert.deepEqual(fresh.journal.map(({ kind }) => kind), ["imported"]);
  assert.equal(statuses(fresh.reservation.requests).R101, "reserved");

  const stale = await changeRequest(api, "issue", imported.revision, "R101");
  assert.deepEqual(stale.data.workspace, fresh);
  assert.equal(stale.status, 409);
  assert.equal((await api.request("export", { revision: imported.revision })).status, 409);

  const missingRequest = await changeRequest(api, "cancel", fresh.revision, "R999");
  assert.ok([400, 404].includes(missingRequest.status), JSON.stringify(missingRequest));
  assert.ok(missingRequest.data.message);
  assert.deepEqual((await api.request("workspace")).data, fresh);
});
