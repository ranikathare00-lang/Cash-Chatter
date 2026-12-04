import nodemailer from "nodemailer";

export type MailProxyOptions = {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
};

export type GmailProxy = (
  path: string,
  options?: MailProxyOptions,
) => Promise<Response>;

const sentMessageIds = new Set<string>();

function rememberMessageId(messageId: string) {
  if (sentMessageIds.size > 1000) {
    const oldest = sentMessageIds.values().next().value;
    if (oldest) sentMessageIds.delete(oldest);
  }
  sentMessageIds.add(messageId);
}

function getSenderAddress(): string | null {
  const explicit = process.env.EMAIL_FROM?.trim() || process.env.SMTP_USER?.trim();
  if (explicit && !/[\r\n]/.test(explicit)) {
    const match = explicit.match(/<([^>]+)>/);
    return (match ? match[1] : explicit).trim();
  }
  return null;
}

function extractHeader(rawMessage: string, name: string): string | null {
  const headerBlock = rawMessage.split(/\r?\n\r?\n/, 1)[0] ?? "";
  const regex = new RegExp(`^${name}:\\s*(.+)$`, "im");
  const match = headerBlock.match(regex);
  return match ? match[1].trim() : null;
}

function decodeRawMime(rawBase64Url: string): string {
  const normalized = rawBase64Url.replaceAll("-", "+").replaceAll("_", "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  return Buffer.from(normalized + padding, "base64").toString("utf8");
}

function decodeBodySection(section: string): { text?: string; html?: string } {
  const [rawHeaders, ...rest] = section.split(/\r?\n\r?\n/);
  const body = rest.join("\r\n\r\n").replace(/\r?\n$/, "");
  const contentType = rawHeaders.match(/^Content-Type:\s*([^\r\n;]+)/im)?.[1]?.toLowerCase();
  const encoding = rawHeaders.match(/^Content-Transfer-Encoding:\s*([^\r\n]+)/im)?.[1]?.toLowerCase();
  const decoded =
    encoding === "base64"
      ? Buffer.from(body.replaceAll(/\s+/g, ""), "base64").toString("utf8")
      : body;
  if (contentType === "text/html") return { html: decoded };
  return { text: decoded };
}

function parseMimeToPayload(rawBase64Url: string): {
  from: string | null;
  to: string | null;
  replyTo: string | null;
  subject: string;
  messageId: string | null;
  text?: string;
  html?: string;
  raw: string;
} {
  const raw = decodeRawMime(rawBase64Url);
  const from = extractHeader(raw, "From");
  const to = extractHeader(raw, "To");
  const replyTo = extractHeader(raw, "Reply-To");
  const subjectHeader = extractHeader(raw, "Subject") ?? "Cash Chatter";
  const subjectMatch = subjectHeader.match(/^=\?UTF-8\?B\?([A-Za-z0-9+/=]+)\?=$/i);
  const subject = subjectMatch
    ? Buffer.from(subjectMatch[1], "base64").toString("utf8")
    : subjectHeader;
  const messageId = extractHeader(raw, "Message-ID");
  const contentType = extractHeader(raw, "Content-Type") ?? "";
  const boundaryMatch = contentType.match(/boundary="([^"]+)"/i);

  let text: string | undefined;
  let html: string | undefined;

  if (boundaryMatch) {
    const boundary = `--${boundaryMatch[1]}`;
    const parts = raw.split(boundary).slice(1, -1);
    for (const part of parts) {
      const parsed = decodeBodySection(part.replace(/^\r?\n/, ""));
      if (parsed.text !== undefined) text = parsed.text;
      if (parsed.html !== undefined) html = parsed.html;
    }
  } else {
    const parsed = decodeBodySection(raw);
    text = parsed.text;
    html = parsed.html;
  }

  return { from, to, replyTo, subject, messageId, text, html, raw };
}

/**
 * Provides an SMTP or Resend-backed mail proxy compatible with the existing
 * message-builder utilities (without any Replit Connectors dependency).
 */
export function createEmailProxy(): GmailProxy {
  return async (path, options = {}) => {
    if (path.startsWith("/gmail/v1/users/me/messages?q=")) {
      const query = decodeURIComponent(path.split("q=")[1] ?? "");
      const id = query.replace(/^rfc822msgid:/, "");
      const wrapped = `<${id}>`;
      return Response.json({
        messages: sentMessageIds.has(wrapped) ? [{ id }] : [],
      });
    }

    const sender = getSenderAddress();

    if (path === "/gmail/v1/users/me/profile") {
      if (!sender) {
        return new Response(JSON.stringify({ error: "Email transport not configured" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }
      return Response.json({ emailAddress: sender });
    }

    if (path === "/gmail/v1/users/me/messages/send") {
      const rawBody =
        typeof options.body === "object" &&
        options.body !== null &&
        "raw" in options.body &&
        typeof (options.body as { raw?: unknown }).raw === "string"
          ? (options.body as { raw: string }).raw
          : null;

      if (!rawBody || !sender) {
        return new Response(JSON.stringify({ error: "Email transport unavailable" }), {
          status: 503,
          headers: { "Content-Type": "application/json" },
        });
      }

      const parsed = parseMimeToPayload(rawBody);
      if (!parsed.to) {
        return new Response(JSON.stringify({ error: "Missing recipient" }), {
          status: 400,
          headers: { "Content-Type": "application/json" },
        });
      }

      const resendKey = process.env.RESEND_API_KEY?.trim();
      if (resendKey) {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${resendKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            from: process.env.EMAIL_FROM?.trim() || sender,
            to: [parsed.to],
            ...(parsed.replyTo ? { reply_to: parsed.replyTo } : {}),
            subject: parsed.subject,
            ...(parsed.text !== undefined ? { text: parsed.text } : {}),
            ...(parsed.html !== undefined ? { html: parsed.html } : {}),
          }),
        });
        if (!response.ok) {
          return new Response("Resend delivery failed", { status: 502 });
        }
        const json = (await response.json()) as { id?: string };
        if (parsed.messageId) rememberMessageId(parsed.messageId);
        return Response.json({ id: json.id ?? "resend-sent" });
      }

      const smtpHost = process.env.SMTP_HOST?.trim();
      if (smtpHost) {
        const port = Number(process.env.SMTP_PORT || 587);
        const transporter = nodemailer.createTransport({
          host: smtpHost,
          port,
          secure: process.env.SMTP_SECURE === "true" || port === 465,
          ...(process.env.SMTP_USER && process.env.SMTP_PASS
            ? {
                auth: {
                  user: process.env.SMTP_USER,
                  pass: process.env.SMTP_PASS,
                },
              }
            : {}),
        });
        const info = await transporter.sendMail({
          envelope: {
            from: sender,
            to: parsed.to,
          },
          raw: parsed.raw,
        });
        if (parsed.messageId) rememberMessageId(parsed.messageId);
        return Response.json({ id: info.messageId || "smtp-sent" });
      }

      return new Response(JSON.stringify({ error: "No SMTP or Resend provider configured" }), {
        status: 503,
        headers: { "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ error: "Unsupported mail route" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  };
}
