import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/server.js";

async function withServer(callback) {
  const { app } = createApp({ reliability: null });
  const server = app.listen(0);
  await once(server, "listening");
  const { port } = server.address();
  try {
    await callback(`http://127.0.0.1:${port}`);
  } finally {
    server.close();
  }
}

test("health exposes safe release metadata without credentials", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.ok, true);
    assert.equal(body.telemetry, "disabled");
    assert.equal("apiKey" in body, false);
  });
});

test("normal API route returns a request correlation id", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/ok`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
    assert.equal((await response.json()).ok, true);
  });
});

test("failure injection returns a safe error envelope", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/fail?kind=database`);
    assert.equal(response.status, 500);
    const body = await response.json();
    assert.equal(body.ok, false);
    assert.equal(body.error, "Injected test failure");
    assert.equal(body.failureKind, "database");
    assert.equal("stack" in body, false);
  });
});

test("burst injection is bounded", async () => {
  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/fail/burst?count=100&kind=network`);
    assert.equal(response.status, 202);
    assert.equal((await response.json()).count, 10);
  });
});
