import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function getDatabasePath() {
  const configured = process.env.DISPATCHER_DB_PATH;
  if (configured === ":memory:") return configured;
  return configured ? resolve(configured) : fileURLToPath(new URL("../data/dispatcher.sqlite", import.meta.url));
}
