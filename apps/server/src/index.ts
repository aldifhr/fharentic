import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { makeAppLive } from "./app.js";
import { DB_FILE } from "./store.js";

/**
 * Fharentic server: Effect HttpRouter + SQLite (Effect SQL).
 * Serves the API on PORT (default 8787) and, when built, the web app from
 * apps/web/dist on the same port.
 */
const PORT = Number(process.env.PORT ?? 8787);

const ServerLive = HttpRouter.serve(makeAppLive(), {
  disableLogger: true,
  disableListenLog: true,
}).pipe(
  Layer.provide(NodeHttpServer.layer(createServer, { port: PORT })),
  Layer.tap(() => Effect.log(`Fharentic API on http://localhost:${PORT} (data: ${DB_FILE})`)),
);

Layer.launch(ServerLive).pipe(NodeRuntime.runMain);
