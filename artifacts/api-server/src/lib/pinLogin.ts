import { PIN_CREDENTIALS_CHANGED_ERROR } from "./authSession";

export type PinLoginUser = {
  id: number;
  pinHash: string;
};

export type PinLoginResult =
  | { kind: "missing" }
  | { kind: "limited" }
  | { kind: "incorrect"; userId: number }
  | { kind: "credentials-changed" }
  | { kind: "authenticated"; userId: number };

type PinLoginDependencies = {
  mobile: string;
  pin: string;
  throttleKey: string;
  findUser: (mobile: string) => Promise<PinLoginUser | undefined>;
  isRateLimited: (key: string, userId?: number) => Promise<boolean>;
  comparePin: (pin: string, pinHash: string) => Promise<boolean>;
  afterAuthenticated: (userId: number) => Promise<void>;
  establishSession: (userId: number, pinHash: string) => Promise<void>;
  recordFailedAuth: (key: string, userId: number) => Promise<void>;
};

export async function authenticateWithPin(
  dependencies: PinLoginDependencies,
): Promise<PinLoginResult> {
  const {
    mobile, pin, throttleKey, findUser, isRateLimited, comparePin, afterAuthenticated,
    establishSession, recordFailedAuth,
  } = dependencies;

  if (await isRateLimited(throttleKey)) return { kind: "limited" };

  const user = await findUser(mobile);
  if (!user) return { kind: "missing" };
  if (await isRateLimited(throttleKey, user.id)) return { kind: "limited" };
  if (!(await comparePin(pin, user.pinHash))) {
    await recordFailedAuth(throttleKey, user.id);
    return { kind: "incorrect", userId: user.id };
  }

  await afterAuthenticated(user.id);
  try {
    await establishSession(user.id, user.pinHash);
  } catch (error) {
    if (
      error !== null &&
      typeof error === "object" &&
      "code" in error &&
      error.code === PIN_CREDENTIALS_CHANGED_ERROR
    ) {
      return { kind: "credentials-changed" };
    }
    throw error;
  }

  return { kind: "authenticated", userId: user.id };
}
