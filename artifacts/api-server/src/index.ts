import "./env";
import app from "./app";
import { closeDatabase } from "@workspace/db";
import { logger } from "./lib/logger";
import { sessionStore } from "./lib/sessionStore";
import { installGracefulShutdown } from "./lib/gracefulShutdown";

const rawPort =
  process.env["PORT"] ??
  (process.env.NODE_ENV === "production" ? undefined : "8080");

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

const server = app.listen(port, (err) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});

installGracefulShutdown(server, [
  { name: "session store", close: () => sessionStore.close() },
  { name: "database pool", close: closeDatabase },
], logger);
