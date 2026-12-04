import { randomUUID } from "node:crypto";
import type { GmailProxy, MailProxyOptions } from "./emailTransport";

export type { GmailProxy, MailProxyOptions };

export class RegistrationEmailDeliveryError extends Error {
  constructor() {
    super("Registration verification email could not be confirmed");
    this.name = "RegistrationEmailDeliveryError";
  }
}

function isSafeEmail(value: unknown): value is string {
  return typeof value === "string" &&
    !/[\r\n\u0000-\u001f\u007f]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

export function buildRegistrationVerificationRawEmail(
  from: string,
  to: string,
  code: string,
  messageId: string,
): string {
  if (
    !isSafeEmail(from) ||
    !isSafeEmail(to) ||
    !/^\d{6}$/.test(code) ||
    !/^<registration-[a-f0-9-]+@cashchatter\.invalid>$/.test(messageId)
  ) {
    throw new RegistrationEmailDeliveryError();
  }

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    "Subject: Verify your Cash Chatter account",
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  const body = [
    "Use this code to verify the email address for your Cash Chatter account:",
    "",
    code,
    "",
    "This code expires in 10 minutes. If you did not request it, you can ignore this email.",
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

/**
 * Sends one message through the existing Gmail connector. Codes are never
 * included in logs or API responses.
 */
export async function sendRegistrationVerificationEmail(
  to: string,
  code: string,
  proxy: GmailProxy,
): Promise<void> {
  const profileResponse = await proxy("/gmail/v1/users/me/profile", { method: "GET" });
  if (!profileResponse.ok) throw new RegistrationEmailDeliveryError();
  const profile = await readJson(profileResponse) as { emailAddress?: unknown } | null;
  if (!profile || !isSafeEmail(profile.emailAddress)) throw new RegistrationEmailDeliveryError();

  const messageId = `<registration-${randomUUID()}@cashchatter.invalid>`;
  const raw = buildRegistrationVerificationRawEmail(profile.emailAddress, to, code, messageId);
  const sendResponse = await proxy("/gmail/v1/users/me/messages/send", {
    method: "POST",
    body: { raw },
  });
  const result = sendResponse.ok
    ? await readJson(sendResponse) as { id?: unknown } | null
    : null;
  if (typeof result?.id !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(result.id)) {
    throw new RegistrationEmailDeliveryError();
  }
}
