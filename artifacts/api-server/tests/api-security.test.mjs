import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import express from "express";
import cors from "cors";
import session from "express-session";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  createApiCorsOptions,
  createApiOriginGuard,
  getSessionCookieOptions,
  getTrustedApiOrigins,
  requireTrustedApiOrigins,
} from "../src/lib/apiSecurity.ts";

const trustedOrigins = ["https://cash-chatter.example"];
const apiEntry = fileURLToPath(new URL("../dist/index.mjs", import.meta.url));

async function getFreePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
  return port;
}

function startProductionApi(port, origins = {}) {
  const child = spawn(
    process.execPath,
    ["--enable-source-maps", apiEntry],
    {
      cwd: path.dirname(apiEntry),
      env: {
        ...process.env,
        NODE_ENV: "production",
        SESSION_SECRET: "api-startup-test-session-secret",
        DATABASE_URL: "postgres://test:test@127.0.0.1:5432/test",
        PORT: String(port),
        APP_ORIGINS: "",
        APP_URL: "",
        ...origins,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  return {
    child,
    get output() {
      return output;
    },
  };
}

function waitForOutput(processInfo, pattern, timeoutMs = 10_000) {
  const { child } = processInfo;
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${pattern}: ${processInfo.output}`));
    }, timeoutMs);
    const checkOutput = () => {
      if (pattern.test(processInfo.output)) {
        cleanup();
        resolve(processInfo.output);
      }
    };
    const onExit = (code, signal) => {
      cleanup();
      reject(
        new Error(
          `API exited before ${pattern} (code ${code}, signal ${signal}): ${processInfo.output}`,
        ),
      );
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.stdout.off("data", checkOutput);
      child.stderr.off("data", checkOutput);
      child.off("exit", onExit);
    };
    child.stdout.on("data", checkOutput);
    child.stderr.on("data", checkOutput);
    child.once("exit", onExit);
    checkOutput();
  });
}

function waitForExit(child, timeoutMs = 10_000) {
  return new Promise((resolve, reject) => {
    if (child.exitCode !== null) {
      resolve({ code: child.exitCode, signal: child.signalCode });
      return;
    }
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("API did not exit after startup failure"));
    }, timeoutMs);
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal });
    });
    child.once("error", (error) => {
      clearTimeout(timeout);
      reject(error);
    });
  });
}

async function assertPortAvailable(port) {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  await new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

async function withServer(app, run) {
  const server = app.listen(0);
  await new Promise((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address();
  try {
    await run(`http://127.0.0.1:${address.port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

test("trusted API origins are explicit, exact, and HTTPS-only in production", () => {
  const origins = getTrustedApiOrigins({
    NODE_ENV: "production",
    APP_ORIGINS:
      "https://cash-chatter.example, http://insecure.example, https://evil.example/path",
    APP_URL: "cash-chatter.supabase.example",
  });

  assert.deepEqual(origins, [
    "https://cash-chatter.example",
    "https://cash-chatter.supabase.example",
  ]);
});

test("same-origin preview requests work even when the preview domain is not listed", async () => {
  const app = express();
  let protectedRouteCalls = 0;
  app.use(createApiOriginGuard([]));
  app.post("/recovery", (_req, res) => {
    protectedRouteCalls += 1;
    res.json({ accepted: true });
  });

  await withServer(app, async (baseUrl) => {
    const sameOrigin = await fetch(`${baseUrl}/recovery`, {
      method: "POST",
      headers: { Origin: baseUrl, "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(sameOrigin.status, 200);
    assert.deepEqual(await sameOrigin.json(), { accepted: true });

    const crossOrigin = await fetch(`${baseUrl}/recovery`, {
      method: "POST",
      headers: { Origin: "https://attacker.example", "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(crossOrigin.status, 403);
    assert.deepEqual(await crossOrigin.json(), {
      error: "Cross-origin requests are not allowed",
    });
    assert.equal(protectedRouteCalls, 1);
  });
});

test("API startup rejects a missing trusted-origin configuration with a clear error", () => {
  assert.throws(
    () =>
      requireTrustedApiOrigins({
        NODE_ENV: "production",
        APP_ORIGINS: "",
        APP_URL: "",
      }),
    (error) => {
      assert.match(error.message, /No trusted app origins are available/);
      assert.match(error.message, /APP_ORIGINS/);
      return true;
    },
  );

  assert.throws(
    () =>
      requireTrustedApiOrigins({
        NODE_ENV: "production",
        APP_ORIGINS: "http://cash-chatter.example",
        APP_URL: "",
      }),
    /HTTP origins are ignored in production/,
  );

  assert.deepEqual(
    requireTrustedApiOrigins({
      NODE_ENV: "production",
      APP_ORIGINS: "https://cash-chatter.example",
    }),
    ["https://cash-chatter.example"],
  );
});

test("production API exits before listening when no trusted origins are configured", async () => {
  const port = await getFreePort();
  const processInfo = startProductionApi(port);
  const result = await waitForExit(processInfo.child);

  assert.equal(result.code, 1, processInfo.output);
  assert.match(processInfo.output, /No trusted app origins are available/);
  assert.match(processInfo.output, /APP_ORIGINS/);
  assert.doesNotMatch(processInfo.output, /Server listening/);
  await assertPortAvailable(port);
});

test("production API serves health checks with an HTTPS trusted origin configured", async (t) => {
  const port = await getFreePort();
  const processInfo = startProductionApi(port, {
    APP_ORIGINS: "https://cash-chatter.example",
  });
  t.after(() => {
    if (processInfo.child.exitCode === null) processInfo.child.kill("SIGTERM");
  });

  const output = await waitForOutput(processInfo, /Server listening/);
  assert.match(output, /Server listening/);

  const response = await fetch(`http://127.0.0.1:${port}/api/healthz`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("configured app origin reaches the real login route while invalid origins are rejected first", async (t) => {
  const port = await getFreePort();
  const processInfo = startProductionApi(port, {
    APP_ORIGINS: trustedOrigins[0],
  });
  t.after(() => {
    if (processInfo.child.exitCode === null) processInfo.child.kill("SIGTERM");
  });

  await waitForOutput(processInfo, /Server listening/);
  const baseUrl = `http://127.0.0.1:${port}`;

  const trustedResponse = await fetch(`${baseUrl}/api/auth/login`, {
    method: "POST",
    headers: {
      Origin: trustedOrigins[0],
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(trustedResponse.status, 400);
  assert.deepEqual(await trustedResponse.json(), {
    error: "Invalid request body",
  });
  assert.equal(
    trustedResponse.headers.get("access-control-allow-origin"),
    trustedOrigins[0],
  );
  assert.equal(
    trustedResponse.headers.get("access-control-allow-credentials"),
    "true",
  );

  for (const origin of [
    "https://attacker.example",
    "null",
    "https://cash-chatter.example/path",
  ]) {
    const rejectedResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: {
        Origin: origin,
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(rejectedResponse.status, 403, `origin ${origin} must be rejected`);
    assert.deepEqual(await rejectedResponse.json(), {
      error: "Cross-origin requests are not allowed",
    });
    assert.equal(
      rejectedResponse.headers.get("access-control-allow-origin"),
      null,
    );
  }
});

test("configured app origin reaches the real registration route while untrusted origins are rejected first", async (t) => {
  const port = await getFreePort();
  const processInfo = startProductionApi(port, {
    APP_ORIGINS: "https://cash-chatter.example",
  });
  t.after(() => {
    if (processInfo.child.exitCode === null) processInfo.child.kill("SIGTERM");
  });

  await waitForOutput(processInfo, /Server listening/);
  const baseUrl = `http://127.0.0.1:${port}`;

  const trustedResponse = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: {
      Origin: "https://cash-chatter.example",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(trustedResponse.status, 400);
  assert.deepEqual(await trustedResponse.json(), {
    error: "Invalid registration request",
  });
  assert.equal(
    trustedResponse.headers.get("access-control-allow-origin"),
    "https://cash-chatter.example",
  );
  assert.equal(
    trustedResponse.headers.get("access-control-allow-credentials"),
    "true",
  );

  const untrustedResponse = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: {
      Origin: "https://attacker.example",
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  assert.equal(untrustedResponse.status, 403);
  assert.deepEqual(await untrustedResponse.json(), {
    error: "Cross-origin requests are not allowed",
  });
  assert.equal(
    untrustedResponse.headers.get("access-control-allow-origin"),
    null,
  );
});

test("production session cookies are Secure, HttpOnly, and SameSite=Lax", () => {
  assert.deepEqual(getSessionCookieOptions(true), {
    httpOnly: true,
    secure: true,
    maxAge: 30 * 24 * 60 * 60 * 1000,
    sameSite: "lax",
  });
  assert.equal(getSessionCookieOptions(false).secure, false);
});

test("untrusted origins cannot use a valid session cookie on a credentialed endpoint", async () => {
  const app = express();
  let protectedRouteCalls = 0;
  app.set("trust proxy", 1);
  app.use(createApiOriginGuard(trustedOrigins));
  app.use(cors(createApiCorsOptions(trustedOrigins)));
  app.use(
    session({
      secret: "api-security-test-secret",
      resave: false,
      saveUninitialized: false,
      cookie: getSessionCookieOptions(true),
    }),
  );
  app.post("/login", (req, res) => {
    req.session.userId = 42;
    res.json({ authenticated: true });
  });
  app.post("/credentialed", (req, res) => {
    protectedRouteCalls += 1;
    if (!req.session.userId) {
      res.status(401).json({ error: "Not authenticated" });
      return;
    }
    res.json({ userId: req.session.userId });
  });

  await withServer(app, async (baseUrl) => {
    const login = await fetch(`${baseUrl}/login`, {
      method: "POST",
      headers: {
        Origin: trustedOrigins[0],
        "X-Forwarded-Proto": "https",
      },
    });
    assert.equal(login.status, 200);
    assert.equal(
      login.headers.get("access-control-allow-origin"),
      trustedOrigins[0],
    );
    assert.equal(login.headers.get("access-control-allow-credentials"), "true");

    const setCookie = login.headers.get("set-cookie");
    assert.ok(setCookie);
    assert.match(setCookie, /;\s*Secure/i);
    assert.match(setCookie, /;\s*HttpOnly/i);
    assert.match(setCookie, /;\s*SameSite=Lax/i);
    const cookie = setCookie.split(";")[0];

    const trustedRequest = await fetch(`${baseUrl}/credentialed`, {
      method: "POST",
      headers: { Origin: trustedOrigins[0], Cookie: cookie },
    });
    assert.equal(trustedRequest.status, 200);
    assert.deepEqual(await trustedRequest.json(), { userId: 42 });
    assert.equal(
      trustedRequest.headers.get("access-control-allow-origin"),
      trustedOrigins[0],
    );

    const untrustedRequest = await fetch(`${baseUrl}/credentialed`, {
      method: "POST",
      headers: { Origin: "https://attacker.example", Cookie: cookie },
    });
    assert.equal(untrustedRequest.status, 403);
    assert.equal(
      untrustedRequest.headers.get("access-control-allow-origin"),
      null,
    );
    assert.deepEqual(await untrustedRequest.json(), {
      error: "Cross-origin requests are not allowed",
    });
    assert.equal(
      protectedRouteCalls,
      1,
      "the protected route must not run for an untrusted origin",
    );

    const untrustedPreflight = await fetch(`${baseUrl}/credentialed`, {
      method: "OPTIONS",
      headers: {
        Origin: "https://attacker.example",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    assert.equal(untrustedPreflight.status, 403);
    assert.equal(
      untrustedPreflight.headers.get("access-control-allow-origin"),
      null,
    );
  });
});
