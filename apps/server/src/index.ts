import { createServer } from "node:http";
import { NodeHttpServer, NodeRuntime } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { HttpRouter } from "effect/http";
import { makeAppLive } from "./app.js";
import { HOST, parsePort } from "./config.js";
import { DB_FILE } from "./store.js";

/**
 * Fharentic server: Effect HttpRouter + SQLite (Effect SQL).
 * Binds 127.0.0.1 only (H1 — no auth, so never expose it to a network) on
 * PORT (default 8787) and, when built, serves the web app from
 * apps/web/dist on the same port.
 */
let PORT: number;
try {
  PORT = parsePort(process.env.PORT);
} catch (e) {
  console.error(e instanceof Error ? e.message : "Invalid PORT.");
  process.exit(1);
}

const ServerLive = HttpRouter.serve(makeAppLive(), {
  disableLogger: true,
  disableListenLog: true,
}).pipe(
  Layer.provide(NodeHttpServer.layer(createServer, { host: HOST, port: PORT })),
  Layer.tap(() =>
    Effect.log(`Fharentic API on http://${HOST}:${PORT} (loopback only; data: ${DB_FILE})`),
  ),
);

Layer.launch(ServerLive).pipe(NodeRuntime.runMain);
