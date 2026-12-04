import type { Request } from "express";
import { randomUUID } from "node:crypto";

declare module "express-session" {
  interface SessionData {
    userId: number;
    pinVerified?: boolean;
    pinHashAtAuthentication?: string;
    deviceId?: string;
    deviceName?: string;
    createdAt?: string;
    lastSeenAt?: string;
  }
}

export const PIN_CREDENTIALS_CHANGED_ERROR = "PIN_CREDENTIALS_CHANGED";

export function getDeviceName(userAgent?: string): string {
  const agent = userAgent ?? "";
  const browser = /Edg\//i.test(agent)
    ? "Edge"
    : /OPR\//i.test(agent)
      ? "Opera"
      : /Firefox\//i.test(agent)
        ? "Firefox"
        : /Chrome\//i.test(agent)
          ? "Chrome"
          : /Safari\//i.test(agent)
            ? "Safari"
            : "Browser";
  const platform = /Android/i.test(agent)
    ? "Android"
    : /iPhone|iPad|iPod/i.test(agent)
      ? "iOS"
      : /Windows/i.test(agent)
        ? "Windows"
        : /Macintosh|Mac OS/i.test(agent)
          ? "macOS"
          : /Linux/i.test(agent)
            ? "Linux"
            : "device";

  return `${browser} on ${platform}`;
}

export async function ensureSessionDeviceInfo(req: Request): Promise<void> {
  if (req.session.deviceId) return;
  const now = new Date().toISOString();
  req.session.deviceId = randomUUID();
  req.session.deviceName = getDeviceName(req.get("user-agent"));
  req.session.createdAt = now;
  req.session.lastSeenAt = now;
  await new Promise<void>((resolve, reject) => {
    req.session.save(error => error ? reject(error) : resolve());
  });
}

export function establishAuthenticatedSession(
  req: Request,
  userId: number,
  pinHashAtAuthentication?: string,
): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate(error => {
      if (error) {
        reject(error);
        return;
      }
      const now = new Date().toISOString();
      req.session.userId = userId;
      req.session.pinVerified = true;
      if (pinHashAtAuthentication) {
        req.session.pinHashAtAuthentication = pinHashAtAuthentication;
      }
      req.session.deviceId = randomUUID();
      req.session.deviceName = getDeviceName(req.get("user-agent"));
      req.session.createdAt = now;
      req.session.lastSeenAt = now;
      req.session.save(saveError => {
        if (!saveError) {
          resolve();
          return;
        }
        req.session.destroy(() => reject(saveError));
      });
    });
  });
}
