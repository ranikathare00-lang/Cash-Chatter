import { createHmac, randomInt } from "node:crypto";

export function generateEmailChangeCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function digestEmailChangeCode(
  secret: string,
  userId: number,
  email: string,
  code: string,
): string {
  return createHmac("sha256", secret)
    .update(`account-email-change\0${userId}\0${email}\0${code}`)
    .digest("hex");
}
