import { PIN_CREDENTIALS_CHANGED_ERROR } from "./authSession";

export type LegacyPinUser = {
  id: number;
  pinHash: string;
  pinUpgradeRequired: boolean;
};

type LegacyPinUpgradeDependencies = {
  mobile: string;
  oldPin: string;
  newPin: string;
  throttleKey: string;
  findUser(mobile: string): Promise<LegacyPinUser | undefined>;
  isRateLimited(key: string, userId?: number): Promise<boolean>;
  comparePin(candidate: string, pinHash: string): Promise<boolean>;
  hashPin(pin: string): Promise<string>;
  replacePin(userId: number, oldHash: string, newHash: string): Promise<boolean>;
  recordFailedAuth(key: string, userId?: number): Promise<void>;
  establishSession(userId: number, pinHash: string): Promise<void>;
};

export type LegacyPinUpgradeResult =
  | { kind: "upgraded"; userId: number }
  | { kind: "incorrect" }
  | { kind: "limited" }
  | { kind: "session-failed" };

export async function upgradeLegacyPin(
  dependencies: LegacyPinUpgradeDependencies,
): Promise<LegacyPinUpgradeResult> {
  const {
    mobile, oldPin, newPin, throttleKey, findUser, isRateLimited, comparePin,
    hashPin, replacePin, recordFailedAuth, establishSession,
  } = dependencies;
  if (await isRateLimited(throttleKey)) return { kind: "limited" };

  const user = await findUser(mobile);
  if (!user || !user.pinUpgradeRequired) {
    await recordFailedAuth(throttleKey);
    return { kind: "incorrect" };
  }
  if (await isRateLimited(throttleKey, user.id)) return { kind: "limited" };
  if (!(await comparePin(oldPin, user.pinHash))) {
    await recordFailedAuth(throttleKey, user.id);
    return { kind: "incorrect" };
  }

  const newHash = await hashPin(newPin);
  if (!(await replacePin(user.id, user.pinHash, newHash))) {
    return { kind: "incorrect" };
  }
  try {
    await establishSession(user.id, newHash);
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === PIN_CREDENTIALS_CHANGED_ERROR
    ) {
      return { kind: "session-failed" };
    }
    return { kind: "session-failed" };
  }
  return { kind: "upgraded", userId: user.id };
}
