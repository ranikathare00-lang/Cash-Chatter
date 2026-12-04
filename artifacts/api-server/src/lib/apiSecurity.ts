import type { RequestHandler } from "express";
import type { CookieOptions } from "express-session";

const LOCAL_DEV_ORIGINS = [
  "http://localhost:21276",
  "http://127.0.0.1:21276",
  "http://localhost:5173",
  "http://127.0.0.1:5173",
  "http://localhost:8080",
  "http://127.0.0.1:8080",
];

function parseOrigin(value: string): URL | undefined {
  const candidate = value.includes("://") ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (
      !["https:", "http:"].includes(url.protocol) ||
      url.username !== "" ||
      url.password !== "" ||
      url.pathname !== "/" ||
      url.search !== "" ||
      url.hash !== ""
    ) {
      return undefined;
    }
    return url;
  } catch {
    return undefined;
  }
}

export function getTrustedApiOrigins(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const configured = [
    ...(env.APP_ORIGINS ?? "").split(/[,\n]/),
    env.APP_URL ?? "",
    env.VERCEL_URL ?? "",
    env.VERCEL_BRANCH_URL ?? "",
    env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
  ];
  const production = env.NODE_ENV === "production";
  const origins = new Set<string>();

  for (const value of configured) {
    const url = parseOrigin(value.trim());
    if (!url || (production && url.protocol !== "https:")) continue;
    origins.add(url.origin);
  }

  if (!production && origins.size === 0) {
    for (const localOrigin of LOCAL_DEV_ORIGINS) {
      origins.add(localOrigin);
    }
  }

  return [...origins];
}

export function requireTrustedApiOrigins(
  env: NodeJS.ProcessEnv = process.env,
): string[] {
  const origins = getTrustedApiOrigins(env);
  if (origins.length === 0) {
    throw new Error(
      "No trusted app origins are available. Set APP_ORIGINS to one or more HTTPS app origins. HTTP origins are ignored in production.",
    );
  }
  return origins;
}

export function isTrustedApiOrigin(
  originHeader: string,
  trustedOrigins: readonly string[],
): boolean {
  const origin = parseOrigin(originHeader);
  // The browser Origin header is a serialized origin, never a URL with a path.
  return Boolean(
    origin &&
    originHeader === origin.origin &&
    trustedOrigins.includes(origin.origin),
  );
}

export function createApiOriginGuard(
  trustedOrigins: readonly string[] = getTrustedApiOrigins(),
): RequestHandler {
  return (req, res, next): void => {
    const origin = req.get("origin");
    const requestOrigin = parseOrigin(`${req.protocol}://${req.get("host") ?? ""}`);
    const sameOriginIsSecureEnough =
      requestOrigin &&
      (process.env.NODE_ENV !== "production" || requestOrigin.protocol === "https:");
    const allowedOrigins = sameOriginIsSecureEnough
      ? [...trustedOrigins, requestOrigin.origin]
      : trustedOrigins;
    if (origin !== undefined && !isTrustedApiOrigin(origin, allowedOrigins)) {
      res.status(403).json({ error: "Cross-origin requests are not allowed" });
      return;
    }
    next();
  };
}

export function createApiCorsOptions(
  trustedOrigins: readonly string[] = getTrustedApiOrigins(),
) {
  return {
    origin(
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) {
      callback(
        null,
        origin !== undefined && isTrustedApiOrigin(origin, trustedOrigins),
      );
    },
    credentials: true,
  };
}

export function getSessionCookieOptions(isProduction: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure: isProduction,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    sameSite: "lax",
  };
}
