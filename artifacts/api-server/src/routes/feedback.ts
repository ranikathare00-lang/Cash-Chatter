import { Router } from "express";
import { createEmailProxy } from "../lib/emailTransport";
import { sendFeedbackEmail } from "../lib/feedback";
import { createFeedbackHandler } from "../lib/feedbackHandler";
import { createFeedbackOriginGuard } from "../lib/feedbackOrigin";
import { reserveFeedbackAttempt } from "../lib/feedbackRateLimit";

const router = Router();

router.post("/feedback", createFeedbackOriginGuard(), createFeedbackHandler({
  reserveAttempt: async (userId, ip) => {
    const secret = process.env.SESSION_SECRET;
    if (!secret) throw new Error("Feedback rate limiting is unavailable");
    return reserveFeedbackAttempt(secret, userId, ip);
  },
  send: async (feedback, userId) => {
    const proxy = createEmailProxy();
    return sendFeedbackEmail(feedback, userId, proxy);
  },
}));

export default router;
