#!/usr/bin/env node

import crypto from "node:crypto";
import {
  assertStagingService,
  getXecurecodeService,
  positiveInteger,
  printSafeResult,
  reportFailure,
  requestJson,
  requiredHttpsUrl,
  requiredEnv,
  requireUuid,
  targetPath,
  unwrapData,
  xecurecodeControlBaseUrl,
} from "./lib/runbook.mjs";

const FAILURE_KINDS = new Set(["database", "dependency", "validation", "auth", "network", "critical"]);
const FULL_COMMIT_SHA = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i;

function targetRequest(targetUrl, path, options = {}) {
  return requestJson({ url: targetPath(targetUrl, path).toString(), ...options });
}

function eventMatches(event, { serviceId, failurePath, requestId, commitHash, release, startedAt }) {
  if (!event || event.serviceId !== serviceId) return false;
  const eventTime = Date.parse(event.timestamp);
  if (!Number.isFinite(eventTime) || eventTime < startedAt - 5_000) return false;
  const requestUrl = event.runtimeContext?.request?.url;
  const eventRequestId = event.runtimeContext?.request?.headers?.["x-request-id"];
  return requestUrl === failurePath
    && eventRequestId === requestId
    && event.commitHash === commitHash
    && event.release === release;
}

function caseMatches(failureCase, { serviceId, fingerprint }) {
  return failureCase?.serviceId === serviceId && failureCase?.fingerprint === fingerprint;
}

async function pollForEvidence({ baseUrl, token, serviceId, failurePath, requestId, commitHash, release, startedAt, timeoutMs, intervalMs }) {
  const deadline = Date.now() + timeoutMs;
  let event;
  let failureCase;

  while (Date.now() <= deadline) {
    const from = new Date(startedAt - 5_000).toISOString();
    const eventsPayload = await requestJson({
      baseUrl,
      path: `events?serviceId=${encodeURIComponent(serviceId)}&from=${encodeURIComponent(from)}&limit=100`,
      token,
    });
    const events = unwrapData(eventsPayload)?.events;
    if (!Array.isArray(events)) throw new Error("XecureCode events response did not contain an events array");
    event = events.find((candidate) => eventMatches(candidate, {
      serviceId,
      failurePath,
      requestId,
      commitHash,
      release,
      startedAt,
    }));

    if (event) {
      const casesPayload = await requestJson({
        baseUrl,
        path: `cases?serviceId=${encodeURIComponent(serviceId)}&limit=100`,
        token,
      });
      const cases = unwrapData(casesPayload)?.cases;
      if (!Array.isArray(cases)) throw new Error("XecureCode cases response did not contain a cases array");
      failureCase = cases.find((candidate) => caseMatches(candidate, {
        serviceId,
        fingerprint: event.fingerprint,
      }));
      if (failureCase) return { event, failureCase };
    }

    await new Promise((resolve) => setTimeout(resolve, Math.min(intervalMs, Math.max(0, deadline - Date.now()))));
  }

  throw new Error(`Timed out after ${timeoutMs}ms waiting for XecureCode event and case evidence`);
}

async function main() {
  const controlBaseUrl = xecurecodeControlBaseUrl();
  const controlToken = requiredEnv("XECURECODE_CONTROL_TOKEN");
  const serviceId = requireUuid("XECURECODE_STAGING_SERVICE_ID");
  const serviceName = requiredEnv("XECURECODE_STAGING_SERVICE_NAME");
  const targetUrl = requiredHttpsUrl("XECURECODE_STAGING_URL").toString();
  const failureKind = process.env.XECURECODE_FAILURE_KIND?.trim() || "database";
  if (!FAILURE_KINDS.has(failureKind)) {
    throw new Error(`XECURECODE_FAILURE_KIND must be one of: ${[...FAILURE_KINDS].join(", ")}`);
  }
  const timeoutMs = positiveInteger("XECURECODE_POLL_TIMEOUT_MS", process.env.XECURECODE_POLL_TIMEOUT_MS, {
    fallback: 120_000,
    min: 5_000,
    max: 600_000,
  });
  const intervalMs = positiveInteger("XECURECODE_POLL_INTERVAL_MS", process.env.XECURECODE_POLL_INTERVAL_MS, {
    fallback: 2_000,
    min: 250,
    max: 30_000,
  });

  const service = await getXecurecodeService({ baseUrl: controlBaseUrl, token: controlToken, serviceId });
  assertStagingService(service, { serviceId, serviceName, deployedUrl: targetUrl });

  const nonce = crypto.randomBytes(32).toString("hex");
  const healthResponse = await targetRequest(targetUrl, "health", {
    requestHeaders: { "x-xecurecode-deployment-nonce": nonce },
    returnMeta: true,
  });
  const health = healthResponse.payload;
  if (!health?.ok || health.telemetry !== "enabled") {
    throw new Error("Staging /health did not report ok=true and telemetry=enabled");
  }
  if (!FULL_COMMIT_SHA.test(health.commit || "") || health.attestation?.nonce !== nonce || health.attestation?.commitSha !== health.commit) {
    throw new Error("Staging /health did not return a matching full-commit deployment attestation");
  }
  if (healthResponse.headers.get("x-xecurecode-deployment-nonce") !== nonce || healthResponse.headers.get("x-xecurecode-commit-sha") !== health.commit) {
    throw new Error("Staging /health attestation headers did not match the challenge and body");
  }
  const normal = await targetRequest(targetUrl, "api/ok");
  if (!normal?.ok) throw new Error("Staging /api/ok did not report ok=true");

  const failurePath = `api/fail?kind=${encodeURIComponent(failureKind)}`;
  const startedAt = Date.now();
  const failureResponse = await requestJson({
    url: targetPath(targetUrl, failurePath).toString(),
    allowStatuses: [500],
    returnMeta: true,
  });
  if (failureResponse.status !== 500) {
    throw new Error(`Expected staging failure route to return 500; received ${failureResponse.status}`);
  }
  const failureBody = failureResponse.payload;
  if (failureBody?.ok !== false || failureBody?.failureKind !== failureKind) {
    throw new Error("Staging failure route returned an unexpected safe error envelope");
  }
  const requestId = failureResponse.headers.get("x-request-id");
  if (!requestId) throw new Error("Staging failure response did not include x-request-id");
  if (failureBody.requestId !== requestId) {
    throw new Error("Staging failure response body/header request IDs did not match");
  }

  const evidence = await pollForEvidence({
    baseUrl: controlBaseUrl,
    token: controlToken,
    serviceId,
    failurePath: `/${failurePath}`,
    requestId,
    commitHash: health.commit,
    release: health.release,
    startedAt,
    timeoutMs,
    intervalMs,
  });

  printSafeResult({
    action: "staging-e2e-passed",
    serviceId,
    serviceName,
    targetUrl,
    baseline: { health: "ok", normalRoute: "ok" },
    failure: {
      kind: failureKind,
      requestId,
      eventId: evidence.event.id,
      fingerprint: evidence.event.fingerprint,
      caseId: evidence.failureCase.id,
      caseStatus: evidence.failureCase.status,
      occurrenceCount: evidence.failureCase.occurrenceCount,
    },
  });
}

main().catch(reportFailure);
