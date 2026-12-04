import { randomUUID } from "node:crypto";
import { createEmailProxy, type GmailProxy } from "./emailTransport";

function isSafeEmail(value: unknown): value is string {
  return typeof value === "string" &&
    !/[\r\n\u0000-\u001f\u007f]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

export function buildPinRecoveryRawEmail(
  from: string,
  to: string,
  code: string,
  messageId: string,
): string {
  if (
    !isSafeEmail(from) ||
    !isSafeEmail(to) ||
    !/^\d{6}$/.test(code) ||
    !/^<pin-recovery-[a-f0-9-]+@cashchatter\.invalid>$/.test(messageId)
  ) {
    throw new Error("PIN recovery email could not be prepared");
  }

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Reset your Cash Chatter PIN",
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  const body = [
    "Use this code to reset the PIN for your Cash Chatter account:",
    "",
    code,
    "",
    "This code expires in 10 minutes. If you did not request a reset, ignore this email.",
  ].join("\n");
  const encodedBody = wrapBase64(Buffer.from(body, "utf8").toString("base64"));
  return Buffer.from(`${headers}\r\n\r\n${encodedBody}\r\n`, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function sendPinRecoveryEmail(
  to: string,
  code: string,
  proxy: GmailProxy,
): Promise<void> {
  const profileResponse = await proxy("/gmail/v1/users/me/profile", { method: "GET" });
  if (!profileResponse.ok) throw new Error("PIN recovery email could not be confirmed");
  const profile = await readJson(profileResponse) as { emailAddress?: unknown } | null;
  if (!profile || !isSafeEmail(profile.emailAddress)) {
    throw new Error("PIN recovery email could not be confirmed");
  }

  const raw = buildPinRecoveryRawEmail(
    profile.emailAddress,
    to,
    code,
    `<pin-recovery-${randomUUID()}@cashchatter.invalid>`,
  );
  const sendResponse = await proxy("/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: { raw },
  });
  const result = sendResponse.ok
    ? await readJson(sendResponse) as { id?: unknown } | null
    : null;
  if (typeof result?.id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(result.id)) {
    throw new Error("PIN recovery email could not be confirmed");
  }
}

export function buildPinResetNoticeRawEmail(
  from: string,
  to: string,
  messageId: string,
): string {
  if (
    !isSafeEmail(from) ||
    !isSafeEmail(to) ||
    !/^<pin-reset-notice-[a-f0-9-]+@cashchatter\.invalid>$/.test(messageId)
  ) {
    throw new Error("PIN reset notice could not be prepared");
  }

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Security alert: Cash Chatter PIN reset",
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  const body = [
    "The PIN for your Cash Chatter account was reset.",
    "",
    "If you did not request this reset, contact support.cashchatter@gmail.com immediately for help securing your account.",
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

export async function sendPinResetNotice(
  to: string,
  proxy: GmailProxy,
): Promise<void> {
  const profileResponse = await proxy("/gmail/v1/users/me/profile", { method: "GET" });
  if (!profileResponse.ok) throw new Error("PIN reset notice could not be confirmed");
  const profile = await readJson(profileResponse) as { emailAddress?: unknown } | null;
  if (!profile || !isSafeEmail(profile.emailAddress)) {
    throw new Error("PIN reset notice could not be confirmed");
  }

  const raw = buildPinResetNoticeRawEmail(
    profile.emailAddress,
    to,
    `<pin-reset-notice-${randomUUID()}@cashchatter.invalid>`,
  );
  const sendResponse = await proxy("/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: { raw },
  });
  const result = sendResponse.ok
    ? await readJson(sendResponse) as { id?: unknown } | null
    : null;
  if (typeof result?.id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(result.id)) {
    throw new Error("PIN reset notice could not be confirmed");
  }
}

/**
 * Delivery is best-effort: an email-provider failure cannot undo a completed
 * PIN reset or leave the customer with an ambiguous API result.
 */
export async function notifyPinReset(
  to: string | null,
  send: (email: string) => Promise<void> = async email => {
    const proxy = createEmailProxy();
    await sendPinResetNotice(email, proxy);
  },
): Promise<void> {
  if (!to || !isSafeEmail(to)) return;
  try {
    await send(to);
  } catch {
    console.error("PIN reset notice delivery failed");
  }
}
