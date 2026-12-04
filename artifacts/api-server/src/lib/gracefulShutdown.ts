import type { Server } from "node:http";
import type { Logger } from "pino";

const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

type ShutdownResource = {
  name: string;
  close: () => void | Promise<void>;
};

type ShutdownLogger = Pick<Logger, "info" | "warn" | "error">;

type GracefulShutdownOptions = {
  timeoutMs?: number;
};

/**
 * Stop accepting requests, allow active requests to finish, then close shared
 * resources. Connections that are still active at the deadline are closed.
 */
export function installGracefulShutdown(
  server: Server,
  resources: ShutdownResource[],
  log: ShutdownLogger,
  options: GracefulShutdownOptions = {},
): void {
  const timeoutMs = options.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  let shuttingDown = false;

  const shutdown = (signal: NodeJS.Signals) => {
    if (shuttingDown) return;
    shuttingDown = true;

    log.info({ signal }, "Graceful shutdown started");

    const deadline = setTimeout(() => {
      log.warn({ timeoutMs }, "Shutdown deadline reached; closing active connections");
      server.closeAllConnections();
    }, timeoutMs);
    const idleConnectionSweep = setInterval(
      () => server.closeIdleConnections(),
      25,
    );

    server.close((serverError) => {
      clearTimeout(deadline);
      clearInterval(idleConnectionSweep);
      if (serverError) {
        log.error({ err: serverError }, "Error while closing the HTTP server");
      }

      void (async () => {
        let closeFailed = Boolean(serverError);

        for (const resource of resources) {
          try {
            await resource.close();
            log.info({ resource: resource.name }, "Shutdown resource closed");
          } catch (error) {
            closeFailed = true;
            log.error(
              { err: error, resource: resource.name },
              "Error while closing shutdown resource",
            );
          }
        }

        if (closeFailed) {
          process.exitCode = 1;
        }
        log.info({}, "Server shutdown complete");
      })();
    });

    server.closeIdleConnections();
  };

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
