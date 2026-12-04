import { randomUUID } from "node:crypto";
import type { GmailProxy } from "./emailTransport";
import { SendFeedbackBody } from "@workspace/api-zod";

export type FeedbackInput = {
  mood: "happy" | "sad" | "confused" | "angry";
  message?: string;
  replyEmail?: string;
};

export type { GmailProxy };

export class FeedbackDeliveryError extends Error {
  constructor() {
    super("Feedback delivery could not be confirmed");
    this.name = "FeedbackDeliveryError";
  }
}

export function parseFeedbackInput(input: unknown) {
  const parsed = SendFeedbackBody.strict().safeParse(input);
  if (!parsed.success || (parsed.data.replyEmail !== undefined && !isHeaderSafeEmail(parsed.data.replyEmail))) {
    return { success: false as const };
  }
  return { success: true as const, data: parsed.data };
}

function isHeaderSafeEmail(value: string): boolean {
  return !/[\r\n\u0000-\u001f\u007f]/.test(value) && /^[\x21-\x7e]+$/.test(value);
}

function isValidMailbox(value: unknown): value is string {
  if (typeof value !== "string" || !isHeaderSafeEmail(value)) return false;
  return SendFeedbackBody.safeParse({ mood: "happy", replyEmail: value }).success;
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

export function buildFeedbackRawEmail(
  fromEmail: string,
  feedback: FeedbackInput,
  userId: number,
  messageId: string,
): string {
  if (
    !isValidMailbox(fromEmail) ||
    !["happy", "sad", "confused", "angry"].includes(feedback.mood) ||
    (feedback.replyEmail !== undefined && !isValidMailbox(feedback.replyEmail)) ||
    !Number.isSafeInteger(userId) ||
    userId <= 0 ||
    !isHeaderSafeEmail(messageId)
  ) {
    throw new FeedbackDeliveryError();
  }

  const headers = [
    `From: ${fromEmail}`,
    "To: support.cashchatter@gmail.com",
    ...(feedback.replyEmail ? [`Reply-To: ${feedback.replyEmail}`] : []),
    `Subject: Cash Chatter feedback: ${feedback.mood}`,
    `Message-ID: ${messageId}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ].join("\r\n");

  const body = [
    `Reaction: ${feedback.mood}`,
    `Account ID: ${userId}`,
    ...(feedback.message === undefined ? [] : ["", "Message:", feedback.message]),
  ].join("\n");
  const encodedBody = wrapBase64(Buffer.from(body, "utf8").toString("base64"));
  return Buffer.from(`${headers}\r\n\r\n${encodedBody}\r\n`, "utf8")
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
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

async function recoverSentMessage(proxy: GmailProxy, messageId: string): Promise<boolean> {
  try {
    const query = encodeURIComponent(`rfc822msgid:${messageId.slice(1, -1)}`);
    const response = await proxy(`/gmail/v1/users/me/messages?q=${query}`, { method: "GET" });
    if (!response.ok) return false;
    const result = await readJson(response) as { messages?: unknown } | null;
    return Array.isArray(result?.messages) &&
      result.messages.some((message: unknown) =>
        typeof message === "object" && message !== null && isGmailMessageId((message as { id?: unknown }).id));
  } catch {
    return false;
  }
}

/**
 * Sends one email attempt. If the send result is ambiguous, it searches Gmail
 * by the attempt's Message-ID; it never retries the non-idempotent send.
 */
export async function sendFeedbackEmail(
  feedback: FeedbackInput,
  userId: number,
  proxy: GmailProxy,
): Promise<{ message: string }> {
  const messageId = `<feedback-${randomUUID()}@cashchatter.invalid>`;
  let profileResponse: Response;
  try {
    profileResponse = await proxy("/gmail/v1/users/me/profile", { method: "GET" });
  } catch {
    throw new FeedbackDeliveryError();
  }
  if (!profileResponse.ok) throw new FeedbackDeliveryError();

  const profile = await readJson(profileResponse) as { emailAddress?: unknown } | null;
  if (!profile || !isValidMailbox(profile.emailAddress)) throw new FeedbackDeliveryError();

  const raw = buildFeedbackRawEmail(profile.emailAddress, feedback, userId, messageId);
  let accepted = false;
  try {
    const sendResponse = await proxy("/gmail/v1/users/me/messages/send", {
      method: "POST",
      body: { raw },
    });
    if (sendResponse.ok) {
      const result = await readJson(sendResponse) as { id?: unknown } | null;
      accepted = isGmailMessageId(result?.id);
    }
  } catch {
    // The send may have reached Gmail even if its response was lost.
  }

  if (!accepted) accepted = await recoverSentMessage(proxy, messageId);
  if (!accepted) throw new FeedbackDeliveryError();
  return { message: "Feedback sent" };
}