import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { createApp } from "../src/server.js";

async function withServer(callback, reliability = null) {
  const { app } = createApp({ reliability });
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

test("burst injection keeps one fingerprint and flushes the SDK batch", async () => {
  const captures = [];
  let flushes = 0;
  const reliability = {
    capture(error, req) {
      captures.push({ error, request: req });
      return Promise.resolve({ ok: true });
    },
    async flush() {
      flushes += 1;
    },
    middleware() {
      return (_error, _req, _res, next) => next();
    },
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/fail/burst?count=10&kind=database`);
    const body = await response.json();
    assert.equal(response.status, 202);
    assert.equal(body.telemetry, "sent");
    assert.equal(captures.length, 10);
    assert.equal(new Set(captures.map(({ error }) => error.message)).size, 1);
    assert.equal(new Set(captures.map(({ request }) => request.headers["x-request-id"])).size, 1);
    assert.equal(captures[0].request.headers["x-request-id"], body.requestId);
    assert.equal(flushes, 1);
  }, reliability);
});

test("failure telemetry carries correlation and redacts platform credentials", async () => {
  const captures = [];
  const reliability = {
    captureSync(error, req) {
      captures.push({ error, headers: { ...req.headers } });
    },
    middleware() {
      return (error, req, _res, next) => {
        this.captureSync(error, req);
        next(error);
      };
    },
  };

  await withServer(async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/fail?kind=database`, {
      headers: {
        "x-request-id": "fixture-correlation-id",
        "xc-api-key": "fixture-secret",
        "xc-service-id": "fixture-service",
        "x-xecurecode-deployment-nonce": "fixture-nonce",
      },
    });
    const body = await response.json();

    assert.equal(response.status, 500);
    assert.equal(body.requestId, "fixture-correlation-id");
    assert.equal(captures.length, 1);
    assert.equal(captures[0].headers["x-request-id"], "fixture-correlation-id");
    assert.equal(captures[0].headers["xc-api-key"], "[REDACTED]");
    assert.equal(captures[0].headers["xc-service-id"], "[REDACTED]");
    assert.equal(captures[0].headers["x-xecurecode-deployment-nonce"], "[REDACTED]");
  }, reliability);
});
