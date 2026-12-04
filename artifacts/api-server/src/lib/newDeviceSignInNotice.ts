import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { db, usersTable } from "@workspace/db";
import type { Request } from "express";
import {
  establishAuthenticatedSession,
  getDeviceName,
} from "./authSession";
import { createEmailProxy, type GmailProxy } from "./emailTransport";

const knownDeviceNames = new Set([
  "Edge on Android", "Edge on iOS", "Edge on Windows", "Edge on macOS", "Edge on Linux", "Edge on device",
  "Opera on Android", "Opera on iOS", "Opera on Windows", "Opera on macOS", "Opera on Linux", "Opera on device",
  "Firefox on Android", "Firefox on iOS", "Firefox on Windows", "Firefox on macOS", "Firefox on Linux", "Firefox on device",
  "Chrome on Android", "Chrome on iOS", "Chrome on Windows", "Chrome on macOS", "Chrome on Linux", "Chrome on device",
  "Safari on Android", "Safari on iOS", "Safari on Windows", "Safari on macOS", "Safari on Linux", "Safari on device",
  "Browser on Android", "Browser on iOS", "Browser on Windows", "Browser on macOS", "Browser on Linux", "Browser on device",
]);

function isSafeEmail(value: unknown): value is string {
  return typeof value === "string" &&
    !/[\r\n\u0000-\u001f\u007f]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function buildNewDeviceSignInRawEmail(
  from: string,
  to: string,
  deviceName: string,
  messageId: string,
): string {
  if (
    !isSafeEmail(from) ||
    !isSafeEmail(to) ||
    !knownDeviceNames.has(deviceName) ||
    !/^<new-device-sign-in-[a-f0-9-]+@cashchatter\.invalid>$/.test(messageId)
  ) {
    throw new Error("New-device sign-in notice could not be prepared");
  }

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Security alert: new Cash Chatter sign-in",
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  const body = [
    "A new sign-in to your Cash Chatter account was detected.",
    "",
    `Browser/device: ${deviceName}`,
    "",
    "If this was you, no action is needed. If you do not recognize this sign-in, open Cash Chatter settings to review your active sessions and sign out devices you do not recognize.",
    "",
    "This is an account security notice. Replies to this email are not monitored.",
  ].join("\n");
  const encodedBody = wrapBase64(Buffer.from(body, "utf8").toString("base64"));
  return Buffer.from(`${headers}\r\n\r\n${encodedBody}\r\n`, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

export async function sendNewDeviceSignInNotice(
  to: string,
  deviceName: string,
  proxy: GmailProxy,
): Promise<void> {
  const profileResponse = await proxy("/gmail/v1/users/me/profile", { method: "GET" });
  if (!profileResponse.ok) throw new Error("New-device sign-in notice could not be confirmed");
  const profile = await readJson(profileResponse) as { emailAddress?: unknown } | null;
  if (!profile || !isSafeEmail(profile.emailAddress)) {
    throw new Error("New-device sign-in notice could not be confirmed");
  }

  const messageId = `<new-device-sign-in-${randomUUID()}@cashchatter.invalid>`;
  const raw = buildNewDeviceSignInRawEmail(profile.emailAddress, to, deviceName, messageId);
  const sendResponse = await proxy("/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: { raw },
  });
  const result = sendResponse.ok
    ? await readJson(sendResponse) as { id?: unknown } | null
    : null;
  if (typeof result?.id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(result.id)) {
    throw new Error("New-device sign-in notice could not be confirmed");
  }
}

export interface NewDeviceSignInNoticeDependencies {
  findVerifiedEmail(userId: number): Promise<string | null>;
  send(email: string, deviceName: string): Promise<void>;
}

const defaultDependencies: NewDeviceSignInNoticeDependencies = {
  async findVerifiedEmail(userId) {
    const [user] = await db.select({
      email: usersTable.email,
      emailVerifiedAt: usersTable.emailVerifiedAt,
    }).from(usersTable).where(eq(usersTable.id, userId)).limit(1);
    return user?.email && user.emailVerifiedAt ? user.email : null;
  },
  async send(email, deviceName) {
    const proxy = createEmailProxy();
    await sendNewDeviceSignInNotice(email, deviceName, proxy);
  },
};

/**
 * Delivery is best-effort so an email-provider problem cannot undo a saved sign-in.
 */
export async function notifyNewDeviceSignIn(
  userId: number,
  deviceName: string,
  dependencies: NewDeviceSignInNoticeDependencies = defaultDependencies,
): Promise<void> {
  try {
    const verifiedEmail = await dependencies.findVerifiedEmail(userId);
    if (!verifiedEmail) return;
    await dependencies.send(verifiedEmail, deviceName);
  } catch {
    console.error("New-device sign-in notice delivery failed");
  }
}

export async function establishAuthenticatedSessionWithNotice(
  req: Request,
  userId: number,
  pinHashAtAuthentication?: string,
  dependencies: NewDeviceSignInNoticeDependencies = defaultDependencies,
): Promise<void> {
  await establishAuthenticatedSession(req, userId, pinHashAtAuthentication);
  const deviceName = req.session.deviceName ?? getDeviceName(req.get("user-agent"));
  await notifyNewDeviceSignIn(userId, deviceName, dependencies);
}
