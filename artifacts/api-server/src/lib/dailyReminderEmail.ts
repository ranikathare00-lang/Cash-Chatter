import { createHash } from "node:crypto";
import type { GmailProxy } from "./emailTransport";

export type DailySummary = {
  currency: "INR" | "USD";
  moneyIn: number;
  expense: number;
  profit: number;
  cashIn: number;
  cashOut: number;
  upiIn: number;
  upiOut: number;
  otherIn: number;
  otherOut: number;
};

export type DailyReminderEmailInput = {
  userId: number;
  storeId: number;
  recipient: string;
  storeName: string;
  localDate: string;
  appUrl: string;
  summary: DailySummary | null;
};

export type DailyReminderContent = {
  messageId: string;
  subject: string;
  text: string;
  html: string;
};

export type { GmailProxy };

export class DailyReminderDeliveryError extends Error {
  constructor() {
    super("Daily reminder email could not be confirmed");
    this.name = "DailyReminderDeliveryError";
  }
}

function isSafeEmail(value: unknown): value is string {
  return typeof value === "string" &&
    !/[\r\n\u0000-\u001f\u007f]/.test(value) &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function cleanStoreName(value: string): string {
  return value.replace(/[\r\n\u0000-\u001f\u007f]/g, " ").trim().slice(0, 160) || "your store";
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "\"": "&quot;",
    "'": "&#39;",
  })[character]!);
}

function formatDate(localDate: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(localDate)) {
    throw new DailyReminderDeliveryError();
  }
  const date = new Date(`${localDate}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== localDate) {
    throw new DailyReminderDeliveryError();
  }
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(date);
}

function formatAmount(value: number, currency: "INR" | "USD"): string {
  if (!Number.isFinite(value)) throw new DailyReminderDeliveryError();
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

function encodeHeader(value: string): string {
  const safe = value.replace(/[\r\n\u0000-\u001f\u007f]/g, " ").trim();
  return `=?UTF-8?B?${Buffer.from(safe, "utf8").toString("base64")}?=`;
}

function makeMessageId(input: DailyReminderEmailInput): string {
  const signature = createHash("sha256")
    .update(`${input.userId}\0${input.storeId}\0${input.recipient.trim().toLowerCase()}\0${input.localDate}`)
    .digest("hex");
  return `<daily-${signature}@cashchatter.invalid>`;
}

export function buildDailyReminderContent(input: DailyReminderEmailInput): DailyReminderContent {
  if (
    !Number.isSafeInteger(input.userId) || input.userId <= 0 ||
    !Number.isSafeInteger(input.storeId) || input.storeId <= 0 ||
    !isSafeEmail(input.recipient) ||
    typeof input.appUrl !== "string"
  ) {
    throw new DailyReminderDeliveryError();
  }
  const appUrl = new URL(input.appUrl);
  if (!["https:", "http:"].includes(appUrl.protocol) || appUrl.username || appUrl.password) {
    throw new DailyReminderDeliveryError();
  }
  const name = cleanStoreName(input.storeName);
  const date = formatDate(input.localDate);
  const safeName = escapeHtml(name);
  const safeUrl = escapeHtml(new URL("/dashboard", appUrl).toString());
  const messageId = makeMessageId(input);
  const settingsUrl = escapeHtml(new URL("/settings", appUrl).toString());

  if (!input.summary) {
    const subject = `No entries yet for ${name} | Cash Chatter`;
    const reminder = `No entries yet today for ${name} — log today's sales or expenses in under 10 seconds!`;
    const text = [
      `Hello,`,
      "",
      reminder,
      "",
      `Open Cash Chatter: ${new URL("/dashboard", appUrl).toString()}`,
      "",
      `You receive this because Daily Reminders are enabled. Change this in Settings: ${new URL("/settings", appUrl).toString()}`,
      "",
      "Cash Chatter",
    ].join("\n");
    const html = `<!doctype html><html><body style="margin:0;background:#f6f4ec;color:#1c2840;font-family:Arial,sans-serif"><div style="max-width:560px;margin:24px auto;padding:28px;background:#fff;border:1px solid #e4e1d7"><div style="font-family:Georgia,serif;font-size:22px;font-weight:bold">Cash Chatter</div><p style="color:#687386;margin:8px 0 22px">${escapeHtml(date)} · ${safeName}</p><h1 style="font-size:22px;line-height:1.35">No entries yet today for ${safeName} — log today's sales or expenses in under 10 seconds!</h1><p style="font-size:15px;line-height:1.6">A quick entry now helps keep your daily records up to date.</p><p style="margin:26px 0"><a href="${safeUrl}" style="display:inline-block;background:#1c2840;color:#fff;padding:14px 20px;text-decoration:none;font-weight:bold;border-radius:6px">Open Cash Chatter</a></p><p style="font-size:12px;color:#687386">Daily reminders are enabled for your account. <a href="${settingsUrl}" style="color:#1c2840">Change reminder settings</a>.</p></div></body></html>`;
    return { messageId, subject, text, html };
  }

  const summary = input.summary;
  const currency = summary.currency;
  const money = (value: number) => formatAmount(value, currency);
  const subject = `Your ${name} daily summary | Cash Chatter`;
  const paymentSummaryLines = [
    `Cash — Money in: ${money(summary.cashIn)} · Money out: ${money(summary.cashOut)}`,
    `UPI — Money in: ${money(summary.upiIn)} · Money out: ${money(summary.upiOut)}`,
    ...(summary.otherIn !== 0 || summary.otherOut !== 0
      ? [`Other methods — Money in: ${money(summary.otherIn)} · Money out: ${money(summary.otherOut)}`]
      : []),
  ];
  const text = [
    `Your daily summary for ${name}`,
    date,
    "",
    `Money In: ${money(summary.moneyIn)}`,
    `Cost / Expenses: ${money(summary.expense)}`,
    `Profit: ${money(summary.profit)}`,
    "",
    ...paymentSummaryLines,
    "",
    `Open Cash Chatter: ${new URL("/dashboard", appUrl).toString()}`,
    "",
    `You receive this because Daily Reminders are enabled. Change this in Settings: ${new URL("/settings", appUrl).toString()}`,
    "",
    "Cash Chatter",
  ].join("\n");
  const metricRows = [
    ["Money In", summary.moneyIn],
    ["Cost / Expenses", summary.expense],
    ["Profit", summary.profit],
  ].map(([label, value]) =>
    `<tr><td style="padding:10px 0;border-bottom:1px solid #e7ebf0;color:#58677b">${label}</td><td style="padding:10px 0;border-bottom:1px solid #e7ebf0;text-align:right;font-weight:bold">${money(Number(value))}</td></tr>`
  ).join("");
  const paymentRowsData: Array<[string, number, number]> = [
    ["Cash", summary.cashIn, summary.cashOut],
    ["UPI", summary.upiIn, summary.upiOut],
  ];
  if (summary.otherIn !== 0 || summary.otherOut !== 0) {
    paymentRowsData.push(["Other methods", summary.otherIn, summary.otherOut]);
  }
  const paymentRows = paymentRowsData.map(([label, received, spent]) =>
    `<tr><td style="padding:9px 0;border-bottom:1px solid #e7ebf0">${label}</td><td style="padding:9px 0;border-bottom:1px solid #e7ebf0;text-align:right">${money(received)}</td><td style="padding:9px 0;border-bottom:1px solid #e7ebf0;text-align:right">${money(spent)}</td></tr>`
  ).join("");
  const html = `<!doctype html><html><body style="margin:0;background:#f6f4ec;color:#1c2840;font-family:Arial,sans-serif"><div style="max-width:560px;margin:24px auto;padding:28px;background:#fff;border:1px solid #e4e1d7"><div style="font-family:Georgia,serif;font-size:22px;font-weight:bold">Cash Chatter</div><p style="color:#687386;margin:8px 0 22px">${escapeHtml(date)} · ${safeName}</p><h1 style="font-size:22px;line-height:1.35;margin-bottom:16px">Your daily summary</h1><table role="presentation" style="width:100%;border-collapse:collapse;font-size:15px">${metricRows}</table><h2 style="font-size:16px;margin:24px 0 8px">Payment methods</h2><table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px"><thead><tr><th style="padding:8px 0;text-align:left;color:#58677b">Method</th><th style="padding:8px 0;text-align:right;color:#58677b">Money in</th><th style="padding:8px 0;text-align:right;color:#58677b">Money out</th></tr></thead><tbody>${paymentRows}</tbody></table><p style="margin:26px 0"><a href="${safeUrl}" style="display:inline-block;background:#1c2840;color:#fff;padding:14px 20px;text-decoration:none;font-weight:bold;border-radius:6px">Open Cash Chatter</a></p><p style="font-size:12px;color:#687386">Daily reminders are enabled for your account. <a href="${settingsUrl}" style="color:#1c2840">Change reminder settings</a>.</p></div></body></html>`;
  return { messageId, subject, text, html };
}

function wrapBase64(value: string): string {
  return value.match(/.{1,76}/g)?.join("\r\n") ?? "";
}

export function buildDailyReminderRawEmail(
  from: string,
  to: string,
  content: DailyReminderContent,
): string {
  if (
    !isSafeEmail(from) ||
    !isSafeEmail(to) ||
    !/^<daily-[a-f0-9]{64}@cashchatter\.invalid>$/.test(content.messageId) ||
    /[\r\n\u0000-\u001f\u007f]/.test(content.subject)
  ) {
    throw new DailyReminderDeliveryError();
  }
  const boundary = `cashchatter-${createHash("sha256").update(content.messageId).digest("hex").slice(0, 24)}`;
  const rawMessage = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(content.subject)}`,
    `Message-ID: ${content.messageId}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    `--${boundary}`,
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(Buffer.from(content.text, "utf8").toString("base64")),
    `--${boundary}`,
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    wrapBase64(Buffer.from(content.html, "utf8").toString("base64")),
    `--${boundary}--`,
    "",
  ].join("\r\n");
  return Buffer.from(rawMessage, "utf8")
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

async function hasSentMessage(proxy: GmailProxy, messageId: string): Promise<boolean> {
  const query = encodeURIComponent(`rfc822msgid:${messageId.slice(1, -1)}`);
  const response = await proxy(`/gmail/v1/users/me/messages?q=${query}`, { method: "GET" });
  if (!response.ok) throw new DailyReminderDeliveryError();
  const result = await readJson(response) as { messages?: unknown } | null;
  return Array.isArray(result?.messages) &&
    result.messages.some(message =>
      typeof message === "object" && message !== null &&
      typeof (message as { id?: unknown }).id === "string",
    );
}

export async function sendDailyReminderEmail(
  input: DailyReminderEmailInput,
  proxy: GmailProxy,
): Promise<"sent" | "already-sent"> {
  const content = buildDailyReminderContent(input);
  if (await hasSentMessage(proxy, content.messageId)) return "already-sent";

  let profileResponse: Response;
  try {
    profileResponse = await proxy("/gmail/v1/users/me/profile", { method: "GET" });
  } catch {
    throw new DailyReminderDeliveryError();
  }
  if (!profileResponse.ok) throw new DailyReminderDeliveryError();
  const profile = await readJson(profileResponse) as { emailAddress?: unknown } | null;
  if (!isSafeEmail(profile?.emailAddress)) throw new DailyReminderDeliveryError();

  let accepted = false;
  try {
    const response = await proxy("/gmail/v1/users/me/messages/send", {
      method: "POST",
      body: { raw: buildDailyReminderRawEmail(profile.emailAddress, input.recipient, content) },
    });
    if (response.ok) {
      const result = await readJson(response) as { id?: unknown } | null;
      accepted = typeof result?.id === "string" && /^[A-Za-z0-9_-]{1,256}$/.test(result.id);
    }
  } catch {
    // Gmail may have accepted the message before the connection failed.
  }
  if (accepted) return "sent";
  if (await hasSentMessage(proxy, content.messageId)) return "sent";
  throw new DailyReminderDeliveryError();
}
