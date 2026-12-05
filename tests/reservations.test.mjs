import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  cancelReservation,
  importReservations,
  issueMaterials,
  serializeReservations,
} from "../server/reservations.ts";

const demo = await readFile(new URL("./fixtures/sample.input.json", import.meta.url), "utf8");

function statuses(state) {
  return Object.fromEntries(state.requests.map(({ id, status }) => [id, status]));
}

function request(id, priority, items) {
  return { id, priority, items };
}

function load(stock, requests) {
  return importReservations(JSON.stringify({ stock, requests }));
}

test("allocates the demo by priority and request number", () => {
  const initial = importReservations(demo);

  assert.deepEqual(initial.requests.map(({ id }) => id), ["R103", "R101", "R102", "R104"]);
  assert.deepEqual(statuses(initial), {
    R103: "reserved",
    R101: "reserved",
    R102: "waiting",
    R104: "reserved",
  });
  assert.deepEqual(initial.requests.find(({ id }) => id === "R102").deficits, { CORD: 2, ONT: 2 });
  assert.deepEqual(initial.freeStock, { CORD: 2, ONT: 2, ADAPTER: 1 });
});

test("cancels the demo reserve without changing its previous state", () => {
  const initial = importReservations(demo);
  const snapshot = structuredClone(initial);
  const { state, newlyReserved } = cancelReservation(initial, "R101");

  assert.deepEqual(initial, snapshot);
  assert.deepEqual(newlyReserved, ["R102"]);
  assert.deepEqual(statuses(state), {
    R103: "reserved",
    R101: "cancelled",
    R102: "reserved",
    R104: "reserved",
  });
  assert.deepEqual(state.freeStock, { CORD: 0, ONT: 1, ADAPTER: 0 });
  assert.ok(state.requests.every(({ deficits }) => Object.keys(deficits).length === 0));
  assert.throws(() => cancelReservation(state, "R101"), /нет действующего резерва/u);
});

test("issues every reserved position without deducting it from free stock again", () => {
  const initial = importReservations(demo);
  const snapshot = structuredClone(initial);
  const { state, items } = issueMaterials(initial, "R101");

  assert.deepEqual(initial, snapshot);
  assert.deepEqual(items, { CORD: 2, ONT: 3 });
  assert.deepEqual(state.freeStock, initial.freeStock);
  assert.deepEqual(statuses(state), {
    R103: "reserved",
    R101: "issued",
    R102: "waiting",
    R104: "reserved",
  });
  assert.deepEqual(state.requests.find(({ id }) => id === "R102").deficits, { CORD: 2, ONT: 2 });

  const accountedStock = { ...state.freeStock };
  for (const request of state.requests) {
    if (request.status !== "issued" && request.status !== "reserved") continue;
    for (const [code, quantity] of Object.entries(request.items)) {
      accountedStock[code] += quantity;
    }
  }
  assert.deepEqual(accountedStock, JSON.parse(demo).stock);

  const exported = JSON.parse(serializeReservations(state));
  assert.deepEqual(exported.free_stock, state.freeStock);
  assert.deepEqual(exported.requests.find(({ id }) => id === "R101"), { id: "R101", status: "issued", shortages: {} });
  items.CORD = 0;
  assert.equal(state.requests.find(({ id }) => id === "R101").items.CORD, 2);
});

test("rejects issuing a missing, waiting, cancelled, or already issued request", () => {
  const initial = importReservations(demo);
  const issued = issueMaterials(initial, "R101").state;
  const cancelled = cancelReservation(initial, "R101").state;
  const error = /нет действующего резерва/u;

  assert.throws(() => issueMaterials(initial, "R999"), error);
  assert.throws(() => issueMaterials(initial, "R102"), error);
  assert.throws(() => issueMaterials(cancelled, "R101"), error);
  assert.throws(() => issueMaterials(issued, "R101"), error);
  assert.throws(() => cancelReservation(issued, "R101"), error);

  const afterOtherCancellation = cancelReservation(issued, "R104").state;
  assert.equal(statuses(afterOtherCancellation).R101, "issued");
  assert.deepEqual(afterOtherCancellation.freeStock, { CORD: 2, ONT: 2, ADAPTER: 3 });
});

test("skips incomplete reservations and calculates shortages against final free stock", () => {
  const state = load({ A: 2, B: 1 }, [
    request("R10", 1, { A: 1, B: 1 }),
    request("R2", 1, { A: 4, B: 1 }),
    request("R3", 2, { A: 1 }),
  ]);

  assert.deepEqual(state.requests.map(({ id }) => id), ["R2", "R10", "R3"]);
  assert.deepEqual(statuses(state), { R2: "waiting", R10: "reserved", R3: "reserved" });
  assert.deepEqual(state.requests[0].deficits, { A: 4, B: 1 });
  assert.deepEqual(state.freeStock, { A: 0, B: 0 });
  assert.throws(() => cancelReservation(state, "R2"), /нет действующего резерва/u);
});

test("allocates by exact numeric suffix and exports by lexicographic identifier", () => {
  const ids = ["A9007199254740993", "Z2", "R10", "R2", "A", "Z9007199254740992", "R02"];
  const state = load({ MATERIAL: 5 }, ids.map((id) => request(id, 1, { MATERIAL: 1 })));

  assert.deepEqual(state.requests.map(({ id }) => id), [
    "R02", "R2", "Z2", "R10", "Z9007199254740992", "A9007199254740993", "A",
  ]);
  assert.deepEqual(state.requests.filter(({ status }) => status === "reserved").map(({ id }) => id), [
    "R02", "R2", "Z2", "R10", "Z9007199254740992",
  ]);
  assert.deepEqual(JSON.parse(serializeReservations(state)).requests.map(({ id }) => id), [
    "A", "A9007199254740993", "R02", "R10", "R2", "Z2", "Z9007199254740992",
  ]);
});

test("redistributes only among waiting requests in allocation order", () => {
  const initial = load({ A: 4, B: 1 }, [
    request("R1", 1, { A: 4 }),
    request("R2", 1, { A: 4, B: 1 }),
    request("R3", 2, { A: 2 }),
    request("R4", 2, { A: 2 }),
    request("R5", 3, { B: 1 }),
  ]);
  const { state, newlyReserved } = cancelReservation(initial, "R1");

  assert.deepEqual(newlyReserved, ["R3", "R4"]);
  assert.deepEqual(statuses(state), {
    R1: "cancelled",
    R2: "waiting",
    R3: "reserved",
    R4: "reserved",
    R5: "reserved",
  });
  assert.deepEqual(state.requests.find(({ id }) => id === "R2").deficits, { A: 4, B: 1 });
  assert.deepEqual(state.freeStock, { A: 0, B: 0 });
});

test("rejects malformed or invalid input with specific errors", () => {
  const invalidCases = [
    [() => importReservations("not JSON"), /некорректный JSON/u],
    [() => importReservations("[]"), /«stock» и «requests»/u],
    [() => importReservations('{"requests":[]}'), /«stock»/u],
    [() => importReservations('{"stock":{}}'), /«requests»/u],
    [() => load([], []), /«stock»/u],
    [() => load({}, {}), /массив заявок/u],
    [() => load({ A: -1 }, []), /от 0/u],
    [() => load({ A: 1.5 }, []), /от 0/u],
    [() => load({ A: Number.MAX_SAFE_INTEGER + 1 }, []), /диапазоне точных целых чисел/u],
    [() => load({ A: 1 }, [request("", 1, { A: 1 })]), /идентификатор/u],
    [() => load({ A: 1 }, [request(undefined, 1, { A: 1 })]), /идентификатор/u],
    [() => load({ A: 1 }, [request("R1", 1, [])]), /объект с кодами/u],
    [() => load({ A: 1 }, [request("R1", 1, undefined)]), /объект с кодами/u],
    [() => load({ A: 1 }, [request("R1", 1, {})]), /укажите хотя бы один материал/iu],
    [() => load({ A: 1 }, [request("R1", 4, { A: 1 })]), /приоритет/u],
    [() => load({ A: 1 }, [request("R1", undefined, { A: 1 })]), /приоритет/u],
    [() => load({ A: 1 }, [request("R1", 1, { A: 0 })]), /положительным/u],
    [() => load({ A: 1 }, [request("R1", 1, { A: -1 })]), /положительным/u],
    [() => load({ A: 1 }, [request("R1", 1, { A: 0.5 })]), /положительным/u],
    [() => load({ A: 1 }, [request("R1", 1, { A: "1" })]), /положительным/u],
    [() => load({ A: 1 }, [request("R1", 1, { B: 1 })]), /материал «B»/iu],
    [() => load({ A: 1 }, [request("R1", 1, { constructor: 1 })]), /отсутствует/u],
    [() => load({ A: 1 }, [request("R1", 1, { A: 1 }), request("R1", 2, { A: 1 })]), /несколько раз/u],
  ];

  for (const [run, reason] of invalidCases) assert.throws(run, reason);
});

test("rejects spaces and control characters anywhere in request IDs or material codes", () => {
  const invalidKeys = [" AB", "AB ", "A B", "A\tB", "A\u00A0B", "A\u0000B", "A\u007FB"];
  const reason = /не может содержать пробелы или управляющие символы/u;

  for (const key of invalidKeys) {
    const printedKey = JSON.stringify(key);
    assert.throws(() => load({ A: 1 }, [request(key, 1, { A: 1 })]), reason, `ID ${printedKey}`);
    assert.throws(() => load({ [key]: 1 }, []), reason, `Stock code ${printedKey}`);
    assert.throws(() => load({ A: 1 }, [request("R1", 1, { [key]: 1 })]), reason, `Item code ${printedKey}`);
  }
});

test("allows an empty dataset without any demand", () => {
  assert.deepEqual(load({}, []), { freeStock: {}, requests: [] });
  assert.deepEqual(load({ A: 0 }, []), { freeStock: { A: 0 }, requests: [] });
});

test("handles zero stock, a UTF-8 BOM, and material codes matching JavaScript property names", () => {
  const state = importReservations('\uFEFF{"stock":{"__proto__":1,"constructor":0},"requests":[{"id":"R1","priority":1,"items":{"__proto__":1}},{"id":"R2","priority":2,"items":{"constructor":1}}]}');

  assert.deepEqual(statuses(state), { R1: "reserved", R2: "waiting" });
  assert.equal(Object.getPrototypeOf(state.freeStock), Object.prototype);
  assert.equal(Object.hasOwn(state.freeStock, "__proto__"), true);
  assert.equal(state.freeStock["__proto__"], 0);
  assert.deepEqual(state.requests[1].deficits, { constructor: 1 });
  const cancelled = cancelReservation(state, "R1").state;
  assert.equal(cancelled.freeStock["__proto__"], 1);
});

test("accepts 500 requests with 20 positions each and produces a deterministic result", () => {
  const stock = Object.fromEntries(Array.from({ length: 100 }, (_, index) => [`M${index}`, 60]));
  const materials = Object.keys(stock);
  const requests = Array.from({ length: 500 }, (_, index) => {
    const first = index % 5 * 20;
    const items = Object.fromEntries(materials.slice(first, first + 20).map((code) => [code, 1]));
    return request(`R${index + 1}`, index % 3 + 1, items);
  });

  const initial = load(stock, requests);
  const replay = load(stock, [...requests].reverse());

  assert.equal(initial.requests.filter(({ status }) => status === "reserved").length, 300);
  assert.equal(initial.requests.filter(({ status }) => status === "waiting").length, 200);
  assert.ok(Object.values(initial.freeStock).every((quantity) => quantity === 0));
  assert.equal(serializeReservations(initial), serializeReservations(replay));
});

test("rejects datasets outside the request, material, and item limits", () => {
  const requests = Array.from({ length: 501 }, (_, index) => request(`R${index}`, 1, { A: 1 }));
  const stock = Object.fromEntries(Array.from({ length: 101 }, (_, index) => [`M${index}`, 1]));
  const items = Object.fromEntries(Object.keys(stock).slice(0, 21).map((code) => [code, 1]));

  assert.throws(() => load({ A: 1 }, requests), /500/u);
  assert.throws(() => load(stock, []), /100/u);
  assert.throws(() => load(items, [request("R1", 1, items)]), /20/u);
});
