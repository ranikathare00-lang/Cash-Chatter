import "./env";
import express, { type Express } from "express";
import cors from "cors";
import pinoHttp from "pino-http";
import session from "express-session";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import router from "./routes";
import { logger } from "./lib/logger";
import { sessionStore } from "./lib/sessionStore";
import {
  createApiCorsOptions,
  createApiOriginGuard,
  getSessionCookieOptions,
  requireTrustedApiOrigins,
} from "./lib/apiSecurity";

if (!process.env.SESSION_SECRET) {
  throw new Error("SESSION_SECRET environment variable is required");
}

const app: Express = express();
app.set("trust proxy", 1);

app.use(
  pinoHttp({
    logger,
    serializers: {
      req(req) {
        return {
          id: req.id,
          method: req.method,
          url: req.url?.split("?")[0],
        };
      },
      res(res) {
        return {
          statusCode: res.statusCode,
        };
      },
    },
  }),
);

const trustedOrigins = requireTrustedApiOrigins();
if (!process.env.VERCEL) {
  sessionStore.startExpiredSessionCleanup((error) => {
    logger.error({ err: error }, "Expired session cleanup failed");
  });
}
app.use(createApiOriginGuard(trustedOrigins));
app.use(cors(createApiCorsOptions(trustedOrigins)));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.use(
  session({
    secret: process.env.SESSION_SECRET,
    store: sessionStore,
    resave: false,
    saveUninitialized: false,
    cookie: getSessionCookieOptions(process.env.NODE_ENV === "production"),
  }),
);

app.use("/api", async (req, res, next) => {
  if (!req.session?.userId || req.session.pinVerified === true) {
    next();
    return;
  }
  if ([
    "/auth/login",
    "/auth/pin/upgrade",
    "/auth/logout",
    "/auth/clerk-session",
    "/auth/clerk-link",
    "/cron/daily-reminders",
  ].includes(req.path)) {
    next();
    return;
  }
  const [user] = await db.select({ pinUpgradeRequired: usersTable.pinUpgradeRequired })
    .from(usersTable)
    .where(eq(usersTable.id, req.session.userId))
    .limit(1);
  if (user && !user.pinUpgradeRequired) {
    req.session.pinVerified = true;
    next();
    return;
  }
  req.session.destroy(() => {
    res.status(401).json({ error: "Your PIN needs to be reset using the verified account email or linked Google sign-in." });
  });
});

app.use("/api", router);

export default app;
