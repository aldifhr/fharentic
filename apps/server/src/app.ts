import { SqliteClient } from "@effect/sql-sqlite-node";
import { Layer } from "effect";
import { makeRoutesLive } from "./http.js";
import { ProviderRegistryLive } from "./providers.js";
import { RunEngineLive } from "./run-engine.js";
import { DB_FILE, makeStoreLive } from "./store.js";
import { defaultProjectDir, makeSchedulerLive } from "./test-service.js";

/** Service composition; `dbFile` is injectable so tests use a temp SQLite DB. */
const makeServicesLive = (dbFile: string = DB_FILE) => {
  const store = makeStoreLive(dbFile).pipe(Layer.provide(SqliteClient.layer({ filename: dbFile })));
  return Layer.mergeAll(store, ProviderRegistryLive, RunEngineLive.pipe(Layer.provide(store)));
};

export const makeAppLive = (dbFile: string = DB_FILE, options: { projectDir?: string } = {}) => {
  const projectDir = options.projectDir ?? defaultProjectDir();
  const services = makeServicesLive(dbFile);
  return Layer.mergeAll(
    makeRoutesLive(projectDir).pipe(Layer.provide(services)),
    makeSchedulerLive(projectDir).pipe(Layer.provide(services)),
  );
};
