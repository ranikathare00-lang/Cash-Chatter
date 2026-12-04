import { Router, type IRouter } from "express";
import {
  ListAuthSessionsResponse,
  RevokeAuthSessionParams,
  RevokeAuthSessionResponse,
} from "@workspace/api-zod";
import { ensureSessionDeviceInfo } from "../lib/authSession";
import { sessionStore, type PostgresSessionStore } from "../lib/sessionStore";

export function createAuthSessionsRouter(
  store: Pick<PostgresSessionStore, "listUserSessions" | "destroyUserSession"> = sessionStore,
): IRouter {
  const router: IRouter = Router();

  router.get("/auth/sessions", async (req, res): Promise<void> => {
    const userId = req.session?.userId;
    if (!userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    await ensureSessionDeviceInfo(req);
    const sessions = await store.listUserSessions(userId, req.sessionID);
    res.json(ListAuthSessionsResponse.parse(sessions));
  });

  router.delete("/auth/sessions/:deviceId", async (req, res): Promise<void> => {
    const userId = req.session?.userId;
    if (!userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    const parsed = RevokeAuthSessionParams.safeParse(req.params);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid device session" });
      return;
    }
    const result = await store.destroyUserSession(
      userId,
      parsed.data.deviceId,
      req.sessionID,
    );
    if (result === "current") {
      res.status(409).json({ error: "This device cannot be signed out remotely" });
      return;
    }
    if (result === "not-found") {
      res.status(404).json({ error: "Device session not found" });
      return;
    }
    res.json(RevokeAuthSessionResponse.parse({ message: "Device signed out" }));
  });

  return router;
}
