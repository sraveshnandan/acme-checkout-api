import assert from "node:assert/strict";
import { createServer } from "node:http";
import { once } from "node:events";
import test from "node:test";
import { ReliabilityClient } from "xecurecode-reliability-sdk";

test("published Node SDK sends the canonical batch contract and redacts request secrets", async () => {
  let received;
  const sink = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    received = {
      method: req.method,
      url: req.url,
      apiKey: req.headers["xc-api-key"],
      serviceId: req.headers["xc-service-id"],
      payload: JSON.parse(Buffer.concat(chunks).toString("utf8")),
    };
    res.writeHead(202, { "content-type": "application/json" });
    res.end(JSON.stringify({ success: true }));
  });
  sink.listen(0);
  await once(sink, "listening");
  const { port } = sink.address();

  const client = new ReliabilityClient({
    apiKey: "xc_live_fixture_key",
    service_id: "00000000-0000-0000-0000-000000000001",
    mode: "production",
    endpoint: `http://127.0.0.1:${port}/api/v1/ingest`,
    release: "fixture-test",
    commitHash: "0123456789012345678901234567890123456789",
  });

  try {
    const resultPromise = client.capture(new Error("E2E database failure"), {
      method: "GET",
      url: "/api/fail?kind=database",
      headers: {
        authorization: "Bearer should-not-persist",
        cookie: "session=should-not-persist",
      },
      body: { password: "should-not-persist", safe: "value" },
    });
    await client.flush();
    const result = await resultPromise;

    assert.equal(result.ok, true);
    assert.equal(received.method, "POST");
    assert.equal(received.url, "/api/v1/ingest/batch");
    assert.equal(received.apiKey, "xc_live_fixture_key");
    assert.equal(received.serviceId, "00000000-0000-0000-0000-000000000001");
    assert.equal(received.payload.length, 1);
    assert.equal(received.payload[0].service, "00000000-0000-0000-0000-000000000001");
    assert.equal(received.payload[0].release, "fixture-test");
    assert.equal(received.payload[0].commitHash, "0123456789012345678901234567890123456789");
    assert.equal(received.payload[0].requestContext.headers.authorization, "[REDACTED]");
    assert.equal(received.payload[0].requestContext.headers.cookie, "[REDACTED]");
    assert.equal(received.payload[0].requestContext.body.password, "[REDACTED]");
  } finally {
    client.shutdown();
    await new Promise((resolve) => sink.close(resolve));
  }
});
