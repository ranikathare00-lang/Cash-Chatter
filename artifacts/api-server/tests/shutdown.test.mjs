import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { request as httpRequest } from "node:http";
import { createServer } from "node:net";
import { fileURLToPath } from "node:url";

const childEntry = fileURLToPath(new URL("./shutdown-child.mjs", import.meta.url));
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

function startShutdownProcess() {
  const child = spawn(process.execPath, [childEntry], {
    stdio: ["ignore", "ignore", "pipe", "ipc"],
  });
  const messages = [];
  let stderr = "";
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    stderr += chunk;
  });
  child.on("message", (message) => messages.push(message));
  return { child, messages, get stderr() { return stderr; } };
}

function waitForMessage(processInfo, predicate, timeoutMs = 5_000) {
  const { child, messages } = processInfo;
  const existing = messages.find(predicate);
  if (existing) return Promise.resolve(existing);

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for child message: ${processInfo.stderr}`));
    }, timeoutMs);
    const check = (message) => {
      if (!predicate(message)) return;
      cleanup();
      resolve(message);
    };
    const onExit = (code, signal) => {
      cleanup();
      reject(new Error(`Child exited before expected message (${code}, ${signal})`));
    };
    const cleanup = () => {
      clearTimeout(timeout);
      child.off("message", check);
      child.off("exit", onExit);
    };
    child.on("message", check);
    child.once("exit", onExit);
  });
}

function waitForExit(child, timeoutMs = 5_000) {
  if (child.exitCode !== null) {
    return Promise.resolve({ code: child.exitCode, signal: child.signalCode });
  }
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("Child did not exit after graceful shutdown"));
    }, timeoutMs);
    child.once("exit", (code, signal) => {
      clearTimeout(timeout);
      resolve({ code, signal });
    });
  });
}

function waitForOutput(processInfo, pattern, timeoutMs = 10_000) {
  const { child } = processInfo;
  if (pattern.test(processInfo.output)) return Promise.resolve(processInfo.output);
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for ${pattern}: ${processInfo.output}`));
    }, timeoutMs);
    const checkOutput = () => {
      if (!pattern.test(processInfo.output)) return;
      cleanup();
      resolve(processInfo.output);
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

async function startHeldRequest(processInfo, port) {
  const request = httpGet(port, "/hold");
  await waitForMessage(processInfo, (message) => message.type === "request-started");
  return { request };
}

function httpGet(port, path) {
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      { hostname: "127.0.0.1", port, path, agent: false },
      (response) => {
      let body = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        resolve({ status: response.statusCode, body });
      });
      },
    );
    request.once("error", reject);
    request.end();
  });
}

async function assertNoLongerAcceptingRequests(port) {
  await assert.rejects(httpGet(port, "/hold"));
}

for (const signal of ["SIGTERM", "SIGINT"]) {
  test(`${signal} drains active requests and closes resources`, async (t) => {
    const processInfo = startShutdownProcess();
    t.after(() => {
      if (processInfo.child.exitCode === null) processInfo.child.kill("SIGKILL");
    });

    const { port } = await waitForMessage(
      processInfo,
      (message) => message.type === "ready",
    );
    const { request: heldRequest } = await startHeldRequest(processInfo, port);

    processInfo.child.kill(signal);
    await waitForMessage(
      processInfo,
      (message) => message.type === "log" && message.message === "Graceful shutdown started",
    );
    await assertNoLongerAcceptingRequests(port);

    processInfo.child.send({ type: "release-request" });
    const response = await heldRequest;
    assert.equal(response.status, 200);
    assert.equal(response.body, "finished");

    assert.deepEqual(await waitForExit(processInfo.child), { code: 0, signal: null });
    assert.deepEqual(
      processInfo.messages
        .filter((message) => message.type === "resource-closed")
        .map((message) => message.name),
      ["session store", "database pool"],
    );
    assert.ok(
      processInfo.messages.some(
        (message) => message.type === "log" && message.message === "Server shutdown complete",
      ),
    );
  });
}

test("shutdown deadline closes requests that do not finish", async (t) => {
  const processInfo = startShutdownProcess();
  t.after(() => {
    if (processInfo.child.exitCode === null) processInfo.child.kill("SIGKILL");
  });

  const { port } = await waitForMessage(processInfo, (message) => message.type === "ready");
  const { request: heldRequest } = await startHeldRequest(processInfo, port);
  processInfo.child.kill("SIGTERM");

  const [requestResult, exitResult] = await Promise.allSettled([
    heldRequest,
    waitForExit(processInfo.child, 5_000),
  ]);
  assert.equal(exitResult.status, "fulfilled");
  assert.deepEqual(exitResult.value, { code: 0, signal: null });
  assert.equal(requestResult.status, "rejected");
  assert.ok(
    processInfo.messages.some(
      (message) => message.type === "log" && message.message === "Shutdown deadline reached; closing active connections",
    ),
  );
  assert.deepEqual(
    processInfo.messages
      .filter((message) => message.type === "resource-closed")
      .map((message) => message.name),
    ["session store", "database pool"],
  );
});

test("the production API closes its session store and database pool on SIGTERM", async (t) => {
  const port = await getFreePort();
  const child = spawn(process.execPath, ["--enable-source-maps", apiEntry], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      SESSION_SECRET: "shutdown-process-test-session-secret",
      DATABASE_URL: "postgres://shutdown:shutdown@127.0.0.1:1/shutdown",
      PORT: String(port),
      APP_ORIGINS: "https://shutdown-test.example",
      REPLIT_DOMAINS: "",
      REPLIT_DEV_DOMAIN: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  child.stdout.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    output += chunk;
  });
  const processInfo = { child, get output() { return output; } };
  t.after(() => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });

  await waitForOutput(processInfo, /Server listening/);
  child.kill("SIGTERM");
  await waitForOutput(processInfo, /Server shutdown complete/);
  assert.deepEqual(await waitForExit(child), { code: 0, signal: null });
  assert.match(output, /"resource":"session store".*"msg":"Shutdown resource closed"/);
  assert.match(output, /"resource":"database pool".*"msg":"Shutdown resource closed"/);
});
