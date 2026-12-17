#!/usr/bin/env node

import {
  assertRenderService,
  assertStagingService,
  getRenderService,
  getXecurecodeService,
  printSafeResult,
  reportFailure,
  renderApiBaseUrl,
  renderEnvPath,
  requestJson,
  requiredHttpsUrl,
  requiredEnv,
  requireUuid,
  xecurecodeControlBaseUrl,
  xecurecodeIngestEndpoint,
} from "./lib/runbook.mjs";

async function main() {
  const controlBaseUrl = xecurecodeControlBaseUrl();
  const controlToken = requiredEnv("XECURECODE_CONTROL_TOKEN");
  const renderBaseUrl = renderApiBaseUrl();
  const renderToken = requiredEnv("RENDER_API_KEY");
  const renderServiceId = requiredEnv("RENDER_SERVICE_ID");
  const renderServiceName = requiredEnv("RENDER_STAGING_SERVICE_NAME");
  const renderEnvironmentId = process.env.RENDER_STAGING_ENVIRONMENT_ID?.trim();
  const serviceId = requireUuid("XECURECODE_STAGING_SERVICE_ID");
  const serviceName = requiredEnv("XECURECODE_STAGING_SERVICE_NAME");
  const deployedUrl = requiredHttpsUrl("XECURECODE_STAGING_URL").toString();
  const apiKey = requiredEnv("XECURECODE_API_KEY");
  const release = requiredEnv("XECURECODE_STAGING_RELEASE");
  const xecurecodeService = await getXecurecodeService({
    baseUrl: controlBaseUrl,
    token: controlToken,
    serviceId,
  });
  assertStagingService(xecurecodeService, { serviceId, serviceName, deployedUrl });
  const renderService = await getRenderService({
    baseUrl: renderBaseUrl,
    token: renderToken,
    serviceId: renderServiceId,
  });
  assertRenderService(renderService, {
    serviceId: renderServiceId,
    serviceName: renderServiceName,
    environmentId: renderEnvironmentId,
  });

  const values = [
    ["NODE_ENV", "staging"],
    ["SERVICE_NAME", serviceName],
    ["RELEASE", release],
    ["XECURECODE_ENDPOINT", xecurecodeIngestEndpoint()],
    ["XECURECODE_DEBUG", "false"],
    ["XECURECODE_SERVICE_ID", serviceId],
    ["XECURECODE_API_KEY", apiKey],
  ];

  for (const [key, value] of values) {
    await requestJson({
      baseUrl: renderBaseUrl,
      path: renderEnvPath(renderServiceId, key),
      method: "PUT",
      token: renderToken,
      body: { value },
    });
  }

  printSafeResult({
    action: "render-env-updated",
    renderServiceId,
    renderServiceName,
    updatedKeys: values.map(([key]) => key),
    note: "Render does not deploy automatically after an environment-variable API update; deploy the intended staging commit separately.",
  });
}

main().catch(reportFailure);
