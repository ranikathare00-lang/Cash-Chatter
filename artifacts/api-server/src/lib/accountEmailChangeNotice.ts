import { randomUUID } from "node:crypto";
import type { GmailProxy } from "./registrationEmail";

export type AccountEmailChangeNoticeProxy = GmailProxy;

export class AccountEmailChangeNoticeError extends Error {
  constructor() {
    super("Account email change notice could not be confirmed");
    this.name = "AccountEmailChangeNoticeError";
  }
}

function isSafeEmail(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !/[\r\n\u0000-\u001f\u007f]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
  );
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

function isGmailMessageId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(value);
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export function buildAccountEmailChangeNoticeRawEmail(
  from: string,
  previousEmail: string,
  newEmail: string,
  messageId: string,
): string {
  if (
    !isSafeEmail(from) ||
    !isSafeEmail(previousEmail) ||
    !isSafeEmail(newEmail) ||
    previousEmail.toLowerCase() === newEmail.toLowerCase() ||
    !/^<account-email-change-[a-f0-9-]+@cashchatter\.invalid>$/.test(messageId)
  ) {
    throw new AccountEmailChangeNoticeError();
  }

  const headers = [
    `From: ${from}`,
    `To: ${previousEmail}`,
    "Subject: Security alert: Cash Chatter account email changed",
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");
  const body = [
    "The email address for your Cash Chatter account was changed.",
    "",
    `The account's new email address is: ${newEmail}`,
    "",
    "If you did not make this change, sign in to Cash Chatter, change your PIN, and contact support.cashchatter@gmail.com.",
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

async function recoverSentMessage(
  proxy: GmailProxy,
  messageId: string,
): Promise<boolean> {
  try {
    const query = encodeURIComponent(`rfc822msgid:${messageId.slice(1, -1)}`);
    const response = await proxy(`/gmail/v1/users/me/messages?q=${query}`, {
      method: "GET",
    });
    if (!response.ok) return false;
    const result = (await readJson(response)) as { messages?: unknown } | null;
    return (
      Array.isArray(result?.messages) &&
      result.messages.some(
        (message: unknown) =>
          typeof message === "object" &&
          message !== null &&
          isGmailMessageId((message as { id?: unknown }).id),
      )
    );
  } catch {
    return false;
  }
}

/**
 * Sends a security notice to the previous address. If Gmail's send result is
 * ambiguous, search by Message-ID instead of retrying a non-idempotent send.
 */
export async function sendAccountEmailChangeNotice(
  previousEmail: string,
  newEmail: string,
  proxy: GmailProxy,
): Promise<void> {
  if (!isSafeEmail(previousEmail) || !isSafeEmail(newEmail)) {
    throw new AccountEmailChangeNoticeError();
  }

  const messageId = `<account-email-change-${randomUUID()}@cashchatter.invalid>`;
  let profileResponse: Response;
  try {
    profileResponse = await proxy("/gmail/v1/users/me/profile", {
      method: "GET",
    });
  } catch {
    throw new AccountEmailChangeNoticeError();
  }
  if (!profileResponse.ok) throw new AccountEmailChangeNoticeError();

  const profile = (await readJson(profileResponse)) as {
    emailAddress?: unknown;
  } | null;
  if (!profile || !isSafeEmail(profile.emailAddress)) {
    throw new AccountEmailChangeNoticeError();
  }

  const raw = buildAccountEmailChangeNoticeRawEmail(
    profile.emailAddress,
    previousEmail,
    newEmail,
    messageId,
  );
  let accepted = false;
  try {
    const sendResponse = await proxy("/gmail/v1/users/me/messages/send", {
      method: "POST",
      body: { raw },
    });
    if (sendResponse.ok) {
      const result = (await readJson(sendResponse)) as { id?: unknown } | null;
      accepted = isGmailMessageId(result?.id);
    }
  } catch {
    // Gmail may have accepted the message even if the response was lost.
  }

  if (!accepted) accepted = await recoverSentMessage(proxy, messageId);
  if (!accepted) throw new AccountEmailChangeNoticeError();
}
