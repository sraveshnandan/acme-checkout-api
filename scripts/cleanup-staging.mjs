#!/usr/bin/env node

import {
  assertRenderService,
  assertStagingService,
  booleanEnv,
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
} from "./lib/runbook.mjs";

async function main() {
  const controlBaseUrl = xecurecodeControlBaseUrl();
  const controlToken = requiredEnv("XECURECODE_CONTROL_TOKEN");
  const serviceId = requireUuid("XECURECODE_STAGING_SERVICE_ID");
  const serviceName = requiredEnv("XECURECODE_STAGING_SERVICE_NAME");
  const deployedUrl = requiredHttpsUrl("XECURECODE_STAGING_URL").toString();
  if (process.env.XECURECODE_CLEANUP_CONFIRM !== "DELETE-STAGING-XECURECODE-SERVICE") {
    throw new Error("Set XECURECODE_CLEANUP_CONFIRM=DELETE-STAGING-XECURECODE-SERVICE to delete the verified staging service");
  }

  const service = await getXecurecodeService({ baseUrl: controlBaseUrl, token: controlToken, serviceId });
  assertStagingService(service, { serviceId, serviceName, deployedUrl });

  const cleanupRenderEnv = booleanEnv("CLEANUP_RENDER_ENV", false);
  if (cleanupRenderEnv) {
    if (process.env.RENDER_CLEANUP_CONFIRM !== "REMOVE-STAGING-ENV") {
      throw new Error("Set RENDER_CLEANUP_CONFIRM=REMOVE-STAGING-ENV to remove the staging XecureCode variables from Render");
    }
    const renderBaseUrl = renderApiBaseUrl();
    const renderToken = requiredEnv("RENDER_API_KEY");
    const renderServiceId = requiredEnv("RENDER_SERVICE_ID");
    const renderServiceName = requiredEnv("RENDER_STAGING_SERVICE_NAME");
    const renderEnvironmentId = process.env.RENDER_STAGING_ENVIRONMENT_ID?.trim();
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

    for (const key of ["XECURECODE_API_KEY", "XECURECODE_SERVICE_ID"]) {
      try {
        await requestJson({
          baseUrl: renderBaseUrl,
          path: renderEnvPath(renderServiceId, key),
          method: "DELETE",
          token: renderToken,
        });
      } catch (error) {
        if (error?.status !== 404) throw error;
      }
    }
  }

  await requestJson({
    baseUrl: controlBaseUrl,
    path: `services/${encodeURIComponent(serviceId)}`,
    method: "DELETE",
    token: controlToken,
  });

  printSafeResult({
    action: "staging-cleanup-complete",
    xecurecodeServiceId: serviceId,
    renderEnvRemoved: cleanupRenderEnv,
    note: "The Render web service itself was not deleted.",
  });
}

main().catch(reportFailure);
