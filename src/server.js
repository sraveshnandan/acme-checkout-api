import crypto from "node:crypto";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { ReliabilityClient } from "xecurecode-reliability-sdk";

const serviceName = process.env.SERVICE_NAME || "acme-checkout-api";
const release = process.env.RELEASE || "local";
const commitHash = process.env.RENDER_GIT_COMMIT || process.env.COMMIT_SHA || "local";
const startedAt = Date.now();

const failureMessages = {
  database: "Database connection timed out while loading the account",
  dependency: "Upstream dependency returned an unavailable response",
  validation: "Request validation failed for the checkout payload",
  auth: "Authentication provider rejected the access token",
  network: "Network socket closed before the upstream response completed",
  critical: "Critical payment processing invariant failed",
};

const telemetrySensitiveHeaders = ["xc-api-key", "xc-service-id", "x-xecurecode-deployment-nonce", "x-xecurecode-deployment-attestation"];

function telemetryRequest(req) {
  const request = Object.create(req);
  const headers = { ...req.headers };

  for (const header of telemetrySensitiveHeaders) {
    if (header in headers) headers[header] = "[REDACTED]";
  }

  Object.defineProperty(request, "headers", { value: headers, enumerable: true });
  return request;
}

function createReliabilityClient() {
  const apiKey = process.env.XECURECODE_API_KEY;
  const serviceId = process.env.XECURECODE_SERVICE_ID;

  if (!apiKey || !serviceId) {
    console.warn("[xecurecode] telemetry disabled: XECURECODE_API_KEY and XECURECODE_SERVICE_ID are required");
    return null;
  }

  return new ReliabilityClient({
    apiKey,
    service_id: serviceId,
    mode: process.env.NODE_ENV || "development",
    endpoint: process.env.XECURECODE_ENDPOINT || "https://api.xecurecode.in/api/v1/ingest",
    commitHash,
    release,
    debug: process.env.XECURECODE_DEBUG === "true",
  });
}

export function createApp({ reliability = createReliabilityClient() } = {}) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.use((req, res, next) => {
    const requestId = req.header("x-request-id") || crypto.randomUUID();
    req.requestId = requestId;
    req.headers["x-request-id"] = requestId;
    res.setHeader("x-request-id", requestId);
    res.setHeader("x-service-name", serviceName);
    next();
  });

  app.get("/health", (req, res) => {
    const nonce = req.header("x-xecurecode-deployment-nonce");
    const hasFullCommit = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i.test(commitHash);
    if (nonce && hasFullCommit) {
      res.setHeader("x-xecurecode-deployment-nonce", nonce);
      res.setHeader("x-xecurecode-commit-sha", commitHash);
    }

    const response = {
      ok: true,
      service: serviceName,
      release,
      commit: commitHash,
      uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
      telemetry: reliability ? "enabled" : "disabled",
    };

    res.json(nonce && hasFullCommit
      ? { ...response, attestation: { nonce, commitSha: commitHash } }
      : response);
  });

  app.get("/api/ok", (req, res) => {
    res.json({ ok: true, message: "Node SDK test service is healthy", requestId: req.requestId });
  });

  app.get("/api/status", (_req, res) => {
    res.json({
      service: serviceName,
      release,
      commit: commitHash,
      telemetry: reliability ? "enabled" : "disabled",
      failureKinds: Object.keys(failureMessages),
    });
  });

  app.post("/api/checkout", (req, res, next) => {
    const scenario = typeof req.query.scenario === "string"
      ? req.query.scenario
      : typeof req.body?.scenario === "string" ? req.body.scenario : "success";

    if (scenario !== "success") {
      const message = failureMessages[scenario] || "Deterministic checkout failure raised by the demo console";
      const error = new Error(message);
      error.name = `Checkout${scenario[0]?.toUpperCase() || "R"}${scenario.slice(1)}Error`;
      error.failureKind = scenario;
      return next(error);
    }

    return res.status(201).json({
      ok: true,
      orderId: `ord_${crypto.randomBytes(5).toString("hex")}`,
      requestId: req.requestId,
      message: "Checkout accepted",
    });
  });

  app.get("/api/fail", (req, _res, next) => {
    const kind = typeof req.query.kind === "string" ? req.query.kind : "runtime";
    const message = failureMessages[kind] || "Deterministic test failure raised by the Node SDK fixture";
    const error = new Error(message);
    error.name = `Injected${kind[0]?.toUpperCase() || "R"}${kind.slice(1)}Error`;
    error.failureKind = kind;
    next(error);
  });

  app.get("/api/fail/burst", async (req, res) => {
    const requested = Number.parseInt(String(req.query.count || "1"), 10);
    const count = Number.isFinite(requested) ? Math.max(1, Math.min(requested, 10)) : 1;
    const kind = typeof req.query.kind === "string" ? req.query.kind : "runtime";
    const message = failureMessages[kind] || "Deterministic test failure raised by the Node SDK fixture";
    let telemetry = "disabled";

    if (reliability) {
      const error = new Error(message);
      error.name = "InjectedBurstError";
      error.failureKind = kind;
      const request = telemetryRequest(req);
      const captures = [];

      for (let index = 0; index < count; index += 1) {
        try {
          captures.push(Promise.resolve(reliability.capture(error, request)));
        } catch (captureError) {
          captures.push(Promise.reject(captureError));
        }
      }

      telemetry = "sent";
      try {
        await reliability.flush();
      } catch {
        telemetry = "failed";
      }
      const results = await Promise.allSettled(captures);
      if (results.some((result) => result.status === "rejected")) telemetry = "failed";
    }

    res.status(202).json({ accepted: true, count, kind, requestId: req.requestId, telemetry });
  });

  if (reliability) {
    const sdkMiddleware = reliability.middleware();
    app.use((error, req, res, next) => sdkMiddleware(error, telemetryRequest(req), res, next));
  }

  const webDist = fileURLToPath(new URL("../web/dist/", import.meta.url));
  if (existsSync(webDist)) {
    app.use(express.static(webDist));
    app.get(/^\/(?!api(?:\/|$)|health$).*/, (_req, res) => {
      res.sendFile(path.join(webDist, "index.html"));
    });
  }

  app.use((error, req, res, _next) => {
    res.status(500).json({
      ok: false,
      error: "Injected test failure",
      requestId: req.requestId,
      failureKind: error?.failureKind || "runtime",
    });
  });

  return { app, reliability };
}

const isMainModule = process.argv[1] && new URL(process.argv[1], "file:").href === import.meta.url;

if (isMainModule) {
  const { app, reliability } = createApp();
  const port = Number.parseInt(process.env.PORT || "3000", 10);
  const server = app.listen(port, () => {
    console.log(`[acme-checkout-api] listening on ${port}`);
  });

  async function shutdown(signal) {
    console.log(`[acme-checkout-api] ${signal} received; shutting down`);
    server.close(async () => {
      if (reliability) {
        await reliability.flush();
        reliability.shutdown();
      }
      process.exit(0);
    });
  }

  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}
