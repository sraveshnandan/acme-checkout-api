#!/usr/bin/env node

import {
  assertStagingService,
  getXecurecodeService,
  printSafeResult,
  reportFailure,
  requestJson,
  requiredHttpsUrl,
  requiredEnv,
  requireUuid,
  sameUrl,
  unwrapData,
  xecurecodeControlBaseUrl,
} from "./lib/runbook.mjs";

async function main() {
  const baseUrl = xecurecodeControlBaseUrl();
  const token = requiredEnv("XECURECODE_CONTROL_TOKEN");
  const serviceName = requiredEnv("XECURECODE_STAGING_SERVICE_NAME");
  const deployedUrl = requiredHttpsUrl("XECURECODE_STAGING_URL").toString();
  const requestedServiceId = process.env.XECURECODE_STAGING_SERVICE_ID?.trim();

  let service;
  let action;

  if (requestedServiceId) {
    const serviceId = requireUuid("XECURECODE_STAGING_SERVICE_ID", requestedServiceId);
    service = await getXecurecodeService({ baseUrl, token, serviceId });
    assertStagingService({ ...service, id: service.id }, { serviceId, serviceName, deployedUrl });
    action = "validated-existing";
  } else {
    const listPayload = await requestJson({
      baseUrl,
      path: "services?page=1&limit=100",
      token,
    });
    const list = unwrapData(listPayload);
    const matches = Array.isArray(list?.items)
      ? list.items.filter((item) => item?.name === serviceName && item?.env === "STAGING")
      : [];

    if (matches.length > 1) {
      throw new Error("More than one matching STAGING service was returned; refusing to choose one");
    }

    if (matches.length === 1) {
      service = await getXecurecodeService({ baseUrl, token, serviceId: matches[0].id });
      assertStagingService({ ...service, id: service.id }, {
        serviceId: service.id,
        serviceName,
        deployedUrl,
      });
      action = "reused-existing";
    } else {
      const payload = await requestJson({
        baseUrl,
        path: "services",
        method: "POST",
        token,
        body: {
          name: serviceName,
          env: "STAGING",
          description: "Disposable staging target for the Node SDK E2E runbook",
          deploymentType: "MANUAL",
          autoRollbackEnabled: false,
          healthCheckUrl: new URL("/health", deployedUrl).toString(),
          deployedUrl,
        },
      });
      service = unwrapData(payload);
      if (!service?.id) throw new Error("XecureCode create service response did not include an ID");
      assertStagingService({ ...service, id: service.id }, {
        serviceId: service.id,
        serviceName,
        deployedUrl,
      });
      action = "created";
    }
  }

  if (!service?.id) throw new Error("XecureCode service response did not include an ID");
  printSafeResult({
    action,
    serviceId: service.id,
    name: service.name,
    env: service.env,
    deployedUrl: service.deployedUrl,
    healthCheckUrl: service.healthCheckUrl,
    next: [
      "Create or supply a short-lived ingest-only API key through the XecureCode dashboard.",
      `Set XECURECODE_STAGING_SERVICE_ID=${service.id} for the remaining runbook commands.`,
      "Do not print or commit the API key; pass it only through XECURECODE_API_KEY.",
    ],
  });
}

main().catch(reportFailure);
