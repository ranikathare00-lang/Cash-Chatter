import { createHmac } from "node:crypto";

export const FEEDBACK_RATE_WINDOW_MS = 15 * 60 * 1000;
export const FEEDBACK_USER_LIMIT = 5;
export const FEEDBACK_IP_LIMIT = 10;

export function makeFeedbackThrottleKeys(secret: string, userId: number, ip: string): [string, string] {
  const digest = (namespace: string, identifier: string) =>
    createHmac("sha256", secret).update(`${namespace}:${identifier}`).digest("hex");
  return [
    `feedback:user:${digest("user", String(userId))}`,
    `feedback:ip:${digest("ip", ip)}`,
  ];
}

export function isFeedbackRateLimited(userAttempts: number, ipAttempts: number): boolean {
  return userAttempts > FEEDBACK_USER_LIMIT || ipAttempts > FEEDBACK_IP_LIMIT;
}