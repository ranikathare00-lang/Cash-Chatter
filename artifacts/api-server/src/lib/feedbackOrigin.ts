import type { RequestHandler } from "express";

function originFromUrl(value: string): string | undefined {
  try {
    const url = new URL(value);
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
    return url.origin;
  } catch {
    return undefined;
  }
}

function configuredOrigin(value: string): string | undefined {
  const candidate = value.includes("://") ? value : `https://${value}`;
  return originFromUrl(candidate);
}

export function isFeedbackOriginAllowed(
  originHeader: string | undefined,
  protocol: string,
  hostHeader: string | undefined,
  configuredDomains: string[] = [],
): boolean {
  if (!originHeader || originHeader === "null") return false;

  // Express derives protocol from the configured trusted proxy hop. Use Host,
  // not X-Forwarded-Host, which is not trusted by this application.
  const targetOrigin = hostHeader ? originFromUrl(`${protocol}://${hostHeader}`) : undefined;
  const requestOrigin = originFromUrl(originHeader);
  if (!requestOrigin || originHeader !== requestOrigin) return false;
  if (targetOrigin && requestOrigin === targetOrigin) return true;

  const explicitOrigins = configuredDomains.flatMap(value =>
    value.split(",").map(part => configuredOrigin(part.trim())).filter((value): value is string => value !== undefined));
  return explicitOrigins.includes(requestOrigin);
}

function runtimeConfiguredDomains(): string[] {
  return [
    ...(process.env.APP_ORIGINS ?? "").split(/[,\n]/),
    process.env.APP_URL ?? "",
    process.env.VERCEL_URL ?? "",
    process.env.VERCEL_BRANCH_URL ?? "",
    process.env.VERCEL_PROJECT_PRODUCTION_URL ?? "",
  ].filter(Boolean);
}

export function createFeedbackOriginGuard(
  getConfiguredDomains: () => string[] = runtimeConfiguredDomains,
): RequestHandler {
  return (req, res, next): void => {
    if (!isFeedbackOriginAllowed(req.get("origin"), req.protocol, req.get("host"), getConfiguredDomains())) {
      res.status(403).json({ error: "Cross-origin feedback requests are not allowed" });
      return;
    }
    next();
  };
}