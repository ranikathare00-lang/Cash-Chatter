import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";
import { pool } from "@workspace/db";

export function createHealthRouter(
  checkDatabase: () => Promise<unknown> = () => pool.query("SELECT 1"),
): IRouter {
  const router: IRouter = Router();

  router.get("/healthz", async (_req, res) => {
    try {
      await checkDatabase();
      const data = HealthCheckResponse.parse({ status: "ok" });
      res.json(data);
    } catch {
      res.status(503).json({ status: "unavailable" });
    }
  });

  return router;
}

export default createHealthRouter();
