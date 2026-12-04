import type { RequestHandler } from "express";
import { SendFeedbackResponse } from "@workspace/api-zod";
import {
  parseFeedbackInput,
  type FeedbackInput,
} from "./feedback";

export type FeedbackHandlerDependencies = {
  reserveAttempt: (userId: number, ip: string) => Promise<boolean>;
  send: (feedback: FeedbackInput, userId: number) => Promise<{ message: string }>;
};

export function createFeedbackHandler(dependencies: FeedbackHandlerDependencies): RequestHandler {
  return async (req, res): Promise<void> => {
    const userId = req.session?.userId;
    if (!Number.isInteger(userId) || (userId as number) <= 0) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }

    const parsed = parseFeedbackInput(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid feedback" });
      return;
    }

    const ip = req.ip ?? req.socket?.remoteAddress ?? "unknown";
    try {
      if (!(await dependencies.reserveAttempt(userId as number, ip))) {
        res.status(429).json({ error: "Feedback submission limit reached; try again later" });
        return;
      }
    } catch {
      res.status(503).json({ error: "Feedback cannot be submitted right now" });
      return;
    }

    try {
      const result = await dependencies.send(parsed.data, userId as number);
      res.json(SendFeedbackResponse.parse(result));
    } catch {
      req.log?.warn("Feedback delivery could not be confirmed");
      res.status(503).json({ error: "Feedback delivery could not be confirmed; it was not retried" });
    }
  };
}