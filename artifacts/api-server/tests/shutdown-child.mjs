import express from "express";
import { installGracefulShutdown } from "../src/lib/gracefulShutdown.ts";

const app = express();
let finishHeldRequest;

app.get("/hold", (_request, response) => {
  process.send({ type: "request-started" });
  finishHeldRequest = () => response.status(200).send("finished");
});

process.on("message", (message) => {
  if (message?.type === "release-request") finishHeldRequest?.();
});
const server = app.listen(0, "127.0.0.1", () => {
  process.send({ type: "ready", port: server.address().port });
});

installGracefulShutdown(
  server,
  [
    {
      name: "session store",
      close() {
        process.send({ type: "resource-closed", name: "session store" });
      },
    },
    {
      name: "database pool",
      close() {
        process.send({ type: "resource-closed", name: "database pool" });
      },
    },
  ],
  {
    info(_fields, message) {
      process.send({ type: "log", message }, () => {
        if (message === "Server shutdown complete") process.disconnect();
      });
    },
    warn(_fields, message) {
      process.send({ type: "log", message });
    },
    error(_fields, message) {
      process.send({ type: "log", message });
    },
  },
  { timeoutMs: 1_200 },
);
