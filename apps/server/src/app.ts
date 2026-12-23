import { SqliteClient } from "@effect/sql-sqlite-node";
import { Layer } from "effect";
import { RoutesLive } from "./http.js";
import { ProviderRegistryLive } from "./providers.js";
import { RunEngineLive } from "./run-engine.js";
import { DB_FILE, makeStoreLive } from "./store.js";

/** Service composition; `dbFile` is injectable so tests use a temp SQLite DB. */
const makeServicesLive = (dbFile: string = DB_FILE) => {
  const store = makeStoreLive(dbFile).pipe(Layer.provide(SqliteClient.layer({ filename: dbFile })));
  return Layer.mergeAll(store, ProviderRegistryLive, RunEngineLive.pipe(Layer.provide(store)));
};

export const makeAppLive = (dbFile: string = DB_FILE) =>
  RoutesLive.pipe(Layer.provide(makeServicesLive(dbFile)));
