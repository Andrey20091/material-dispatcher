export function summarizeWarehouse({ freeStock, requests }) {
  const rows = new Map(Object.entries(freeStock).map(([code, free]) => [
    code,
    { code, free, reserved: 0, issued: 0, requests: [] },
  ]));

  for (const { id, status, items } of requests) {
    if (status !== "reserved" && status !== "issued") continue;

    for (const [code, quantity] of Object.entries(items)) {
      const row = rows.get(code);
      if (!row) continue;

      row[status] += quantity;
      row.requests.push({ id, status, quantity });
    }
  }

  return [...rows.values()];
}
