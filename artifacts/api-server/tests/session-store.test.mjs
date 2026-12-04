import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import express from "express";
import session from "express-session";
import { pool } from "@workspace/db";
import { PostgresSessionStore } from "../src/lib/sessionStore.ts";
import {
  establishAuthenticatedSession,
  PIN_CREDENTIALS_CHANGED_ERROR,
} from "../src/lib/authSession.ts";
import { authenticateWithPin } from "../src/lib/pinLogin.ts";
import { createAuthSessionsRouter } from "../src/routes/authSessions.ts";

class MemorySessionDatabase {
  rows = new Map();
  userPinHashes = new Map();

  async query(statement, values = []) {
    if (statement.includes("SELECT sid") && statement.includes("expire <= NOW()")) {
      assert.match(statement, /LIMIT \$1\s+FOR UPDATE SKIP LOCKED/);
      const limit = values[0];
      const expired = [...this.rows.entries()]
        .filter(([, row]) => new Date(row.expire) <= new Date())
        .sort(([, first], [, second]) => new Date(first.expire) - new Date(second.expire))
        .slice(0, limit);
      for (const [sid] of expired) this.rows.delete(sid);
      return { rows: [], rowCount: expired.length };
    }
    if (statement.startsWith("SELECT sess, expire")) {
      const row = this.rows.get(values[0]);
      return { rows: row ? [{ sess: row.sess, expire: row.expire }] : [] };
    }
    if (statement.includes("WHERE sess->>'userId' = $1 AND expire > NOW()")) {
      return {
        rows: [...this.rows.entries()]
          .filter(([, row]) => String(row.sess.userId) === values[0] && new Date(row.expire) > new Date())
          .map(([sid, row]) => ({ sid, sess: row.sess, expire: row.expire })),
      };
    }
    if (statement.includes("sess->>'deviceId' = $2")) {
      const [userId, deviceId] = values;
      const match = [...this.rows.entries()].find(([, row]) =>
        String(row.sess.userId) === userId &&
        row.sess.deviceId === deviceId &&
        new Date(row.expire) > new Date()
      );
      return { rows: match ? [{ sid: match[0] }] : [] };
    }
    if (statement.includes("SET sess = jsonb_set(")) {
      const row = this.rows.get(values[0]);
      if (row && String(row.sess.userId) === values[2] && !row.sess.deviceId) {
        row.sess.deviceId = values[1];
        row.sess.deviceName = "Earlier session";
      }
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith("UPDATE session SET sess = $2::jsonb")) {
      const row = this.rows.get(values[0]);
      if (row && String(row.sess.userId) === values[2]) row.sess = JSON.parse(values[1]);
      return { rows: [], rowCount: row ? 1 : 0 };
    }
    if (statement.startsWith("DELETE FROM session") && statement.includes("sess->>'userId' = $2")) {
      const row = this.rows.get(values[0]);
      if (row && String(row.sess.userId) === values[1]) {
        this.rows.delete(values[0]);
        return { rows: [], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    }
    if (statement.startsWith("INSERT INTO session") && statement.includes("FROM users")) {
      assert.match(statement, /FOR UPDATE/);
      const [sid, serializedSession, expire, userId, pinHash] = values;
      if (this.userPinHashes.get(Number(userId)) !== pinHash) {
        return { rows: [], rowCount: 0 };
      }
      this.rows.set(sid, { sess: JSON.parse(serializedSession), expire });
      return { rows: [], rowCount: 1 };
    }
    if (statement.startsWith("INSERT INTO session")) {
      this.rows.set(values[0], {
        sess: JSON.parse(values[1]),
        expire: values[2],
      });
      return { rows: [], rowCount: 1 };
    }
    if (statement.includes("sess->>'userId' = $1") && statement.includes("sid <> $2")) {
      const userId = String(values[0]);
      const currentSessionId = values[1];
      for (const [sid, row] of this.rows) {
        if (String(row.sess.userId) === userId && sid !== currentSessionId) {
          this.rows.delete(sid);
        }
      }
      return { rows: [] };
    }
    if (statement.startsWith("DELETE FROM session WHERE sid")) {
      this.rows.delete(values[0]);
      return { rows: [] };
    }
    if (statement.startsWith("UPDATE session SET expire")) {
      const row = this.rows.get(values[0]);
      if (row) row.expire = values[1];
      return { rows: [] };
    }
    if (statement.startsWith("UPDATE session SET sess = $2::jsonb, expire = $3")) {
      const row = this.rows.get(values[0]);
      if (row) {
        row.sess = JSON.parse(values[1]);
        row.expire = values[2];
      }
      return { rows: [] };
    }
    throw new Error(`Unexpected session-store query: ${statement}`);
  }
}

test("expired session cleanup removes a bounded batch and preserves active sessions", async () => {
  const database = new MemorySessionDatabase();
  const store = new PostgresSessionStore(database);
  const expiredAt = new Date(Date.now() - 60_000);
  database.rows.set("expired-session", {
    sess: { userId: 41 },
    expire: expiredAt,
  });
  database.rows.set("active-session", {
    sess: { userId: 41 },
    expire: new Date(Date.now() + 60_000),
  });

  assert.equal(await store.cleanupExpiredSessions(), 1);
  assert.equal(database.rows.has("expired-session"), false);
  assert.equal(database.rows.has("active-session"), true);
});

test("expired session cleanup deletes no more than its fixed batch limit", async () => {
  const database = new MemorySessionDatabase();
  const store = new PostgresSessionStore(database);
  const expiredAt = new Date(Date.now() - 60_000);
  for (let index = 0; index < 501; index += 1) {
    database.rows.set(`expired-${index}`, {
      sess: { userId: 41 },
      expire: expiredAt,
    });
  }

  assert.equal(await store.cleanupExpiredSessions(), 500);
  assert.equal(database.rows.size, 1);
});

async function withServer(app, run) {
  const server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test("PIN-change session revocation keeps the current device signed in and rejects other devices", async () => {
  const store = new PostgresSessionStore(new MemorySessionDatabase());
  const app = express();
  app.use(session({
    secret: "session-store-test-secret",
    store,
    resave: false,
    saveUninitialized: false,
  }));
  app.post("/login/:userId", (req, res) => {
    req.session.userId = Number(req.params.userId);
    res.json({ sessionId: req.sessionID });
  });
  app.get("/me", (req, res) => {
    if (!req.session.userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    res.json({ userId: req.session.userId });
  });

  await withServer(app, async (baseUrl) => {
    const logIn = async (userId) => {
      const response = await fetch(`${baseUrl}/login/${userId}`, { method: "POST" });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return { cookie, sessionId: (await response.json()).sessionId };
    };
    const currentDevice = await logIn(42);
    const otherDevice = await logIn(42);
    const unrelatedUser = await logIn(99);

    const beforeRevocation = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: otherDevice.cookie },
    });
    assert.equal(beforeRevocation.status, 200);

    await store.destroyOtherUserSessions(42, currentDevice.sessionId);

    const currentDeviceResponse = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: currentDevice.cookie },
    });
    assert.equal(currentDeviceResponse.status, 200);
    assert.deepEqual(await currentDeviceResponse.json(), { userId: 42 });

    const otherDeviceResponse = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: otherDevice.cookie },
    });
    assert.equal(otherDeviceResponse.status, 401);
    assert.deepEqual(await otherDeviceResponse.json(), { error: "Not authenticated" });

    const unrelatedUserResponse = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: unrelatedUser.cookie },
    });
    assert.equal(unrelatedUserResponse.status, 200);
    assert.deepEqual(await unrelatedUserResponse.json(), { userId: 99 });
  });
});

test("session listing and single-device revocation are scoped to the user and preserve the current session", async () => {
  const database = new MemorySessionDatabase();
  const store = new PostgresSessionStore(database);
  const app = express();
  app.use(session({
    secret: "session-store-test-secret",
    store,
    resave: false,
    saveUninitialized: false,
  }));
  app.post("/login/:userId", (req, res) => {
    req.session.userId = Number(req.params.userId);
    req.session.deviceId = randomUUID();
    req.session.deviceName = `Test device ${req.params.userId}`;
    req.session.createdAt = new Date().toISOString();
    req.session.lastSeenAt = new Date().toISOString();
    res.json({ sessionId: req.sessionID, deviceId: req.session.deviceId });
  });
  app.get("/me", (req, res) => {
    if (!req.session.userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    res.json({ userId: req.session.userId });
  });

  await withServer(app, async (baseUrl) => {
    const logIn = async (userId) => {
      const response = await fetch(`${baseUrl}/login/${userId}`, { method: "POST" });
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      return { cookie, ...(await response.json()) };
    };
    const current = await logIn(11);
    const other = await logIn(11);
    const unrelated = await logIn(22);
    database.rows.set("legacy-session", {
      sess: { userId: 11 },
      expire: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });

    const visible = await store.listUserSessions(11, current.sessionId);
    assert.equal(visible.length, 3);
    assert.ok(visible.some((item) => item.isCurrent && item.deviceId === current.deviceId));
    assert.ok(visible.some((item) => !item.isCurrent && item.deviceId === other.deviceId));
    const legacy = visible.find((item) => item.deviceName === "Earlier session");
    assert.ok(legacy);
    assert.match(legacy.deviceId, /^[0-9a-f-]{36}$/i);
    assert.equal(legacy.createdAt, null);
    assert.equal(database.rows.get("legacy-session").sess.deviceId, legacy.deviceId);
    assert.equal(JSON.stringify(visible).includes(current.sessionId), false);
    assert.equal(JSON.stringify(visible).includes(other.sessionId), false);

    assert.equal(await store.destroyUserSession(11, current.deviceId, current.sessionId), "current");
    assert.equal(await store.destroyUserSession(11, other.deviceId, current.sessionId), "revoked");
    assert.equal(await store.destroyUserSession(11, unrelated.deviceId, current.sessionId), "not-found");
    assert.equal(await store.destroyUserSession(11, other.deviceId, current.sessionId), "not-found");
    assert.equal(database.rows.has(current.sessionId), true);
    assert.equal(database.rows.has(other.sessionId), false);
    assert.equal(database.rows.has("legacy-session"), true);
    assert.equal(database.rows.has(unrelated.sessionId), true);

    const currentResponse = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: current.cookie },
    });
    const revokedResponse = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: other.cookie },
    });
    const unrelatedResponse = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: unrelated.cookie },
    });
    assert.equal(currentResponse.status, 200);
    assert.equal(revokedResponse.status, 401);
    assert.equal(unrelatedResponse.status, 200);
  });
});

test("session routes require authentication before listing or revoking devices", async () => {
  const app = express();
  app.use(session({
    secret: "session-store-test-secret",
    resave: false,
    saveUninitialized: false,
  }));
  app.use(createAuthSessionsRouter({
    listUserSessions: async () => [],
    destroyUserSession: async () => "not-found",
  }));

  await withServer(app, async (baseUrl) => {
    const listResponse = await fetch(`${baseUrl}/auth/sessions`);
    assert.equal(listResponse.status, 401);
    assert.deepEqual(await listResponse.json(), { error: "Not authenticated" });

    const revokeResponse = await fetch(
      `${baseUrl}/auth/sessions/00000000-0000-4000-8000-000000000001`,
      { method: "DELETE" },
    );
    assert.equal(revokeResponse.status, 401);
    assert.deepEqual(await revokeResponse.json(), { error: "Not authenticated" });
  });
});

test("session routes reject malformed IDs, protect other users, and preserve the current device", async () => {
  const database = new MemorySessionDatabase();
  const store = new PostgresSessionStore(database);
  const app = express();
  app.use(session({
    secret: "session-store-test-secret",
    store,
    resave: false,
    saveUninitialized: false,
  }));
  app.post("/login/:userId", (req, res) => {
    req.session.userId = Number(req.params.userId);
    req.session.deviceId = randomUUID();
    req.session.deviceName = `Test device ${req.params.userId}`;
    req.session.createdAt = new Date().toISOString();
    req.session.lastSeenAt = new Date().toISOString();
    res.json({ sessionId: req.sessionID, deviceId: req.session.deviceId });
  });
  app.get("/me", (req, res) => {
    if (!req.session.userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    res.json({ userId: req.session.userId });
  });
  app.use(createAuthSessionsRouter(store));

  await withServer(app, async (baseUrl) => {
    const logIn = async (userId) => {
      const response = await fetch(`${baseUrl}/login/${userId}`, { method: "POST" });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return { cookie, ...(await response.json()) };
    };
    const current = await logIn(31);
    const otherDevice = await logIn(31);
    const unrelatedUser = await logIn(32);

    const malformedResponse = await fetch(`${baseUrl}/auth/sessions/not-a-device-id`, {
      method: "DELETE",
      headers: { Cookie: current.cookie },
    });
    assert.equal(malformedResponse.status, 400);
    assert.deepEqual(await malformedResponse.json(), { error: "Invalid device session" });
    assert.equal(database.rows.has(otherDevice.sessionId), true);

    const crossUserResponse = await fetch(
      `${baseUrl}/auth/sessions/${encodeURIComponent(unrelatedUser.deviceId)}`,
      { method: "DELETE", headers: { Cookie: current.cookie } },
    );
    assert.equal(crossUserResponse.status, 404);
    assert.deepEqual(await crossUserResponse.json(), { error: "Device session not found" });
    assert.equal(database.rows.has(unrelatedUser.sessionId), true);

    const currentDeviceResponse = await fetch(
      `${baseUrl}/auth/sessions/${encodeURIComponent(current.deviceId)}`,
      { method: "DELETE", headers: { Cookie: current.cookie } },
    );
    assert.equal(currentDeviceResponse.status, 409);
    assert.deepEqual(await currentDeviceResponse.json(), {
      error: "This device cannot be signed out remotely",
    });
    assert.equal(database.rows.has(current.sessionId), true);

    const remainingCurrent = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: current.cookie },
    });
    assert.equal(remainingCurrent.status, 200);
    assert.deepEqual(await remainingCurrent.json(), { userId: 31 });
  });
});

test("PIN change and login overlap cannot leave an old-PIN session active", async () => {
  const database = new MemorySessionDatabase();
  const store = new PostgresSessionStore(database);
  const app = express();
  const account = { id: 73, mobile: "5555555555", pin: "123456" };
  database.userPinHashes.set(account.id, account.pin);

  app.use(express.json());
  app.use(session({
    secret: "session-store-test-secret",
    store,
    resave: false,
    saveUninitialized: false,
  }));

  let signalOldPinVerified;
  const oldPinVerified = new Promise((resolve) => { signalOldPinVerified = resolve; });
  let continueOldPinLogin;
  const waitBeforeSavingLogin = new Promise((resolve) => { continueOldPinLogin = resolve; });
  let pauseFirstLogin = true;

  app.post("/login", async (req, res) => {
    const result = await authenticateWithPin({
      mobile: account.mobile,
      pin: req.body.pin,
      throttleKey: "test-login",
      findUser: async () => ({ id: account.id, pinHash: account.pin }),
      isRateLimited: async () => false,
      comparePin: async (pin, pinHash) => {
        const matches = pin === pinHash;
        if (matches && pauseFirstLogin) {
          pauseFirstLogin = false;
          signalOldPinVerified();
          await waitBeforeSavingLogin;
        }
        return matches;
      },
      afterAuthenticated: async () => undefined,
      establishSession: (userId, pinHash) => establishAuthenticatedSession(req, userId, pinHash),
      recordFailedAuth: async () => undefined,
    });
    if (result.kind === "incorrect" || result.kind === "credentials-changed") {
      res.status(401).json({ error: "Incorrect mobile number or PIN" });
      return;
    }
    if (result.kind !== "authenticated") {
      res.status(result.kind === "limited" ? 429 : 404).json({ error: "Login unavailable" });
      return;
    }
    res.json({ user: { id: result.userId, mobile: account.mobile } });
  });

  app.post("/change-pin", async (req, res) => {
    account.pin = req.body.newPin;
    database.userPinHashes.set(account.id, account.pin);
    await store.destroyOtherUserSessions(account.id, req.sessionID);
    res.json({ message: "PIN changed" });
  });
  app.get("/me", (req, res) => {
    if (req.session.userId !== account.id) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    res.json({ userId: req.session.userId });
  });

  await withServer(app, async (baseUrl) => {
    const oldLoginPromise = fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "123456" }),
    });
    await oldPinVerified;

    const pinChangeResponse = await fetch(`${baseUrl}/change-pin`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ newPin: "654321" }),
    });
    assert.equal(pinChangeResponse.status, 200);
    continueOldPinLogin();

    const oldLoginResponse = await oldLoginPromise;
    assert.equal(oldLoginResponse.status, 401);
    assert.deepEqual([...database.rows.keys()], []);

    const newLogin = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pin: "654321" }),
    });
    assert.equal(newLogin.status, 200);
    const newSessionCookie = newLogin.headers.get("set-cookie")?.split(";")[0];
    assert.ok(newSessionCookie);
    const authenticatedNewSession = await fetch(`${baseUrl}/me`, {
      headers: { Cookie: newSessionCookie },
    });
    assert.equal(authenticatedNewSession.status, 200);
    assert.deepEqual(await authenticatedNewSession.json(), { userId: account.id });
  });
});

test("email and Google sign-ins cannot persist after a PIN change commits", async (t) => {
  for (const provider of ["email", "Google"]) {
    await t.test(`${provider} sign-in rejects stale credentials and accepts current credentials`, async () => {
      const database = new MemorySessionDatabase();
      const store = new PostgresSessionStore(database);
      const account = { id: 84, pinHash: "pin-before-change" };
      database.userPinHashes.set(account.id, account.pinHash);

      let signalProviderAuthenticated;
      const providerAuthenticated = new Promise((resolve) => {
        signalProviderAuthenticated = resolve;
      });
      let continueProviderSignIn;
      const waitBeforePersistence = new Promise((resolve) => {
        continueProviderSignIn = resolve;
      });
      let pauseNextSignIn = true;

      const app = express();
      app.use(express.json());
      app.use(session({
        secret: "session-store-test-secret",
        store,
        resave: false,
        saveUninitialized: false,
      }));

      app.post("/provider-sign-in", async (_req, res, next) => {
        const pinHashAtAuthentication = database.userPinHashes.get(account.id);
        if (pauseNextSignIn) {
          pauseNextSignIn = false;
          signalProviderAuthenticated();
          await waitBeforePersistence;
        }
        try {
          await establishAuthenticatedSession(_req, account.id, pinHashAtAuthentication);
          res.json({ userId: account.id });
        } catch (error) {
          if (error?.code === PIN_CREDENTIALS_CHANGED_ERROR) {
            res.status(401).json({ error: "Your PIN changed. Sign in again." });
            return;
          }
          next(error);
        }
      });
      app.post("/change-pin", async (_req, res) => {
        account.pinHash = "pin-after-change";
        database.userPinHashes.set(account.id, account.pinHash);
        await store.destroyOtherUserSessions(account.id, "current-session");
        res.json({ changed: true });
      });
      app.get("/me", (req, res) => {
        if (req.session.userId !== account.id) {
          res.status(401).json({ error: "Not authenticated" });
          return;
        }
        res.json({ userId: req.session.userId });
      });

      await withServer(app, async (baseUrl) => {
        const staleSignInPromise = fetch(`${baseUrl}/provider-sign-in`, { method: "POST" });
        await providerAuthenticated;

        const pinChangeResponse = await fetch(`${baseUrl}/change-pin`, { method: "POST" });
        assert.equal(pinChangeResponse.status, 200, `${provider}: PIN change should commit`);
        continueProviderSignIn();

        const staleSignInResponse = await staleSignInPromise;
        assert.equal(staleSignInResponse.status, 401, `${provider}: stale provider sign-in should fail`);
        assert.deepEqual([...database.rows.keys()], [], `${provider}: stale sign-in must not save a session`);

        const currentSignInResponse = await fetch(`${baseUrl}/provider-sign-in`, { method: "POST" });
        assert.equal(currentSignInResponse.status, 200, `${provider}: current provider sign-in should succeed`);
        const currentCookie = currentSignInResponse.headers.get("set-cookie")?.split(";")[0];
        assert.ok(currentCookie, `${provider}: successful sign-in should set a cookie`);

        const authenticatedResponse = await fetch(`${baseUrl}/me`, {
          headers: { Cookie: currentCookie },
        });
        assert.equal(authenticatedResponse.status, 200, `${provider}: current session should remain active`);
        assert.deepEqual(await authenticatedResponse.json(), { userId: account.id });
      });
    });
  }
});

async function waitForPostgresLockWait(pid, message) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const { rows } = await pool.query(
      "SELECT wait_event_type FROM pg_stat_activity WHERE pid = $1",
      [pid],
    );
    if (rows[0]?.wait_event_type === "Lock") return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`Timed out waiting for PostgreSQL lock: ${message}`);
}

test("PostgreSQL serializes PIN changes and session writes in either order", {
  skip: !process.env.DATABASE_URL,
}, async (t) => {
  t.after(() => pool.end());

  for (const ordering of ["login-write-first", "pin-change-first"]) {
    await t.test(ordering, async () => {
      const mobile = `session-race-${randomUUID()}`;
      const oldPinHash = `old-${randomUUID()}`;
      const newPinHash = `new-${randomUUID()}`;
      const insertedUser = await pool.query(
        `INSERT INTO users (mobile, pin_hash, pin_upgrade_required)
         VALUES ($1, $2, false)
         RETURNING id`,
        [mobile, oldPinHash],
      );
      const userId = insertedUser.rows[0].id;
      const sessionClient = await pool.connect();

      let signalSessionWriteStarted;
      const sessionWriteStarted = new Promise((resolve) => {
        signalSessionWriteStarted = resolve;
      });
      let releaseSessionWrite;
      const waitToCommitSessionWrite = new Promise((resolve) => {
        releaseSessionWrite = resolve;
      });
      let signalPinChangeStarted;
      const pinChangeStarted = new Promise((resolve) => {
        signalPinChangeStarted = resolve;
      });
      let signalPinChangeUpdated;
      const pinChangeUpdated = new Promise((resolve) => {
        signalPinChangeUpdated = resolve;
      });
      let releasePinChange;
      const waitToCommitPinChange = new Promise((resolve) => {
        releasePinChange = resolve;
      });
      let pinChangePid;
      let pendingLogin;
      let pendingPinChange;

      const database = {
        query: async (statement, values) => {
          const guardedSessionInsert =
            statement.startsWith("INSERT INTO session") &&
            statement.includes("FROM users");
          if (!guardedSessionInsert || ordering !== "login-write-first") {
            return sessionClient.query(statement, values);
          }

          await sessionClient.query("BEGIN");
          try {
            const result = await sessionClient.query(statement, values);
            signalSessionWriteStarted();
            await waitToCommitSessionWrite;
            await sessionClient.query("COMMIT");
            return result;
          } catch (error) {
            await sessionClient.query("ROLLBACK");
            throw error;
          }
        },
      };
      const store = new PostgresSessionStore(database);
      const app = express();
      app.use(express.json());
      app.use(session({
        secret: "postgres-session-race-test-secret",
        store,
        resave: false,
        saveUninitialized: false,
      }));

      app.post("/login", async (req, res, next) => {
        try {
          const result = await authenticateWithPin({
            mobile,
            pin: req.body.pin,
            throttleKey: `session-race-${userId}`,
            findUser: async (candidateMobile) => {
              const found = await pool.query(
                "SELECT id, pin_hash FROM users WHERE mobile = $1",
                [candidateMobile],
              );
              const row = found.rows[0];
              return row ? { id: row.id, pinHash: row.pin_hash } : undefined;
            },
            isRateLimited: async () => false,
            comparePin: async (candidate, pinHash) =>
              (candidate === "111111" && pinHash === oldPinHash) ||
              (candidate === "222222" && pinHash === newPinHash),
            afterAuthenticated: async () => undefined,
            establishSession: (id, pinHash) =>
              establishAuthenticatedSession(req, id, pinHash),
            recordFailedAuth: async () => undefined,
          });
          if (result.kind !== "authenticated") {
            res.status(401).json({ error: "Login failed" });
            return;
          }
          res.json({ userId: result.userId });
        } catch (error) {
          next(error);
        }
      });

      app.post("/change-pin", async (req, res, next) => {
        const client = await pool.connect();
        pinChangePid = client.processID;
        signalPinChangeStarted();
        try {
          await client.query("BEGIN");
          await client.query(
            `UPDATE users
             SET pin_hash = $1, pin_upgrade_required = false
             WHERE id = $2`,
            [newPinHash, userId],
          );
          await client.query(
            `DELETE FROM session
             WHERE sess->>'userId' = $1
               AND sid <> $2`,
            [String(userId), req.sessionID],
          );
          if (ordering === "pin-change-first") {
            signalPinChangeUpdated();
            await waitToCommitPinChange;
          }
          await client.query("COMMIT");
          res.json({ changed: true });
        } catch (error) {
          await client.query("ROLLBACK");
          next(error);
        } finally {
          client.release();
        }
      });

      app.get("/me", (req, res) => {
        if (req.session.userId !== userId) {
          res.status(401).json({ error: "Not authenticated" });
          return;
        }
        res.json({ userId: req.session.userId });
      });
      app.use((error, _req, res, next) => {
        if (error?.code === PIN_CREDENTIALS_CHANGED_ERROR) {
          if (!res.headersSent) res.status(401).json({ error: "Login failed" });
          return;
        }
        next(error);
      });

      const requestJson = (url, body) => fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });

      try {
        await withServer(app, async (baseUrl) => {
          if (ordering === "login-write-first") {
            pendingLogin = requestJson(`${baseUrl}/login`, { pin: "111111" });
            await sessionWriteStarted;

            pendingPinChange = requestJson(`${baseUrl}/change-pin`, {});
            await pinChangeStarted;
            await waitForPostgresLockWait(pinChangePid, "PIN change waits for login's user-row lock");
            releaseSessionWrite();
          } else {
            pendingPinChange = requestJson(`${baseUrl}/change-pin`, {});
            await pinChangeUpdated;

            pendingLogin = requestJson(`${baseUrl}/login`, { pin: "111111" });
            await waitForPostgresLockWait(
              sessionClient.processID,
              "login session write waits for PIN change's user-row lock",
            );
            releasePinChange();
          }

          const [pinChangeResponse, oldLoginResponse] = await Promise.all([
            pendingPinChange,
            pendingLogin,
          ]);
          assert.equal(pinChangeResponse.status, 200);
          if (ordering === "pin-change-first") {
            assert.equal(oldLoginResponse.status, 401);
          } else {
            assert.equal(oldLoginResponse.status, 200);
          }

          const storedSessions = await pool.query(
            "SELECT sid FROM session WHERE sess->>'userId' = $1",
            [String(userId)],
          );
          assert.deepEqual(
            storedSessions.rows,
            [],
            "the stale-PIN login must not leave an active session after the PIN change",
          );

          const oldCookie = oldLoginResponse.headers.get("set-cookie")?.split(";")[0];
          if (ordering === "login-write-first") assert.ok(oldCookie);
          if (oldCookie) {
            const staleSessionResponse = await fetch(`${baseUrl}/me`, {
              headers: { Cookie: oldCookie },
            });
            assert.equal(staleSessionResponse.status, 401);
          }

          const newLoginResponse = await requestJson(`${baseUrl}/login`, { pin: "222222" });
          assert.equal(newLoginResponse.status, 200);
          const newCookie = newLoginResponse.headers.get("set-cookie")?.split(";")[0];
          assert.ok(newCookie);
          const newSessionResponse = await fetch(`${baseUrl}/me`, {
            headers: { Cookie: newCookie },
          });
          assert.equal(newSessionResponse.status, 200);
          assert.deepEqual(await newSessionResponse.json(), { userId });
        });
      } finally {
        releaseSessionWrite();
        releasePinChange();
        await Promise.allSettled([pendingLogin, pendingPinChange].filter(Boolean));
        sessionClient.release();
        await pool.query("DELETE FROM session WHERE sess->>'userId' = $1", [String(userId)]);
        await pool.query("DELETE FROM users WHERE id = $1", [userId]);
      }
    });
  }
});
