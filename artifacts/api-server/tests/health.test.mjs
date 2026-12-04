import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createHealthRouter } from "../src/routes/health.ts";

async function withHealthServer(checkDatabase, run) {
  const app = express();
  app.use(createHealthRouter(checkDatabase));
  const server = app.listen(0);

  try {
    await new Promise((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await run(`http://127.0.0.1:${address.port}/healthz`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
}

test("health check reports healthy when the database is reachable", async () => {
  let checked = false;
  await withHealthServer(async () => {
    checked = true;
  }, async (url) => {
    const response = await fetch(url);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { status: "ok" });
  });
  assert.equal(checked, true);
});

test("health check reports unavailable when the database cannot be reached", async () => {
  await withHealthServer(async () => {
    throw new Error("database connection failed");
  }, async (url) => {
    const response = await fetch(url);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { status: "unavailable" });
  });
});
