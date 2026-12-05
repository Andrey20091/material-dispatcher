import assert from "node:assert/strict";
import test from "node:test";
import { summarizeWarehouse } from "../src/lib/warehouse.js";

test("tracks free, reserved, and issued quantities per code without changing the source", () => {
  const reservation = {
    freeStock: JSON.parse('{"ONT":0,"ont":3,"__proto__":0,"constructor":0,"CORD":1}'),
    requests: [
      { id: "R1", status: "reserved", items: { ONT: 2, CORD: 4 } },
      { id: "R2", status: "reserved", items: JSON.parse('{"ONT":1,"__proto__":3}') },
      { id: "R3", status: "issued", items: { ONT: 4, constructor: 2 } },
      { id: "R4", status: "waiting", items: { ONT: 5 } },
      { id: "R5", status: "cancelled", items: { CORD: 4 } },
    ],
  };
  const original = JSON.stringify(reservation);
  const summary = summarizeWarehouse(reservation);

  assert.deepEqual(summary.map(({ code, free, reserved, issued }) => [code, free, reserved, issued]), [
    ["ONT", 0, 3, 4], ["ont", 3, 0, 0], ["__proto__", 0, 3, 0], ["constructor", 0, 0, 2], ["CORD", 1, 4, 0],
  ]);
  assert.deepEqual(summary[0].requests, [
    { id: "R1", status: "reserved", quantity: 2 },
    { id: "R2", status: "reserved", quantity: 1 },
    { id: "R3", status: "issued", quantity: 4 },
  ]);
  assert.deepEqual(summary[1].requests, []);
  assert.equal(JSON.stringify(reservation), original);
});
