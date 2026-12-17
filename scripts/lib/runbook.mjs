const DEFAULT_XECURECODE_CONTROL_BASE_URL = "https://api.xecurecode.in/api/v1";
const DEFAULT_XECURECODE_INGEST_ENDPOINT = "https://api.xecurecode.in/api/v1/ingest";
const DEFAULT_RENDER_API_BASE_URL = "https://api.render.com/v1";
const DEFAULT_TIMEOUT_MS = 15_000;

export const RUNBOOK_DEFAULTS = {
  xecurecodeControlBaseUrl: DEFAULT_XECURECODE_CONTROL_BASE_URL,
  xecurecodeIngestEndpoint: DEFAULT_XECURECODE_INGEST_ENDPOINT,
  renderApiBaseUrl: DEFAULT_RENDER_API_BASE_URL,
};

export class RunbookError extends Error {
  constructor(message, { status, cause } = {}) {
    super(message, { cause });
    this.name = "RunbookError";
    this.status = status;
  }
}

export function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new RunbookError(`Missing required environment variable: ${name}`);
  }
  if (value.includes("\r") || value.includes("\n")) {
    throw new RunbookError(`Environment variable ${name} must not contain a newline`);
  }
  return value;
}

export function optionalEnv(name, fallback = undefined) {
  const value = process.env[name]?.trim();
  return value || fallback;
}

export function requiredHttpsUrl(name, value = requiredEnv(name)) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new RunbookError(`${name} must be a valid URL`);
  }
  if (parsed.protocol !== "https:") {
    throw new RunbookError(`${name} must use https://`);
  }
  if (parsed.username || parsed.password) {
    throw new RunbookError(`${name} must not contain URL credentials`);
  }
  return parsed;
}

export function requiredHttpsBaseUrl(name, value) {
  const parsed = requiredHttpsUrl(name, value);
  parsed.pathname = parsed.pathname.replace(/\/+$/, "");
  parsed.search = "";
  parsed.hash = "";
  return parsed;
}

export function requireUuid(name, value = requiredEnv(name)) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)) {
    throw new RunbookError(`${name} must be a UUID`);
  }
  return value;
}

export function positiveInteger(name, value, { fallback, min = 1, max = Number.MAX_SAFE_INTEGER } = {}) {
  const raw = value ?? fallback;
  if (raw === undefined || raw === "") {
    throw new RunbookError(`Missing required numeric value: ${name}`);
  }
  const parsed = Number(raw);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new RunbookError(`${name} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}

export function booleanEnv(name, fallback = false) {
  const value = optionalEnv(name);
  if (value === undefined) return fallback;
  if (value === "true") return true;
  if (value === "false") return false;
  throw new RunbookError(`${name} must be true or false`);
}

export function sameUrl(left, right) {
  const normalize = (value) => {
    const parsed = new URL(value);
    parsed.pathname = parsed.pathname.replace(/\/+$/, "") || "/";
    return parsed.toString();
  };
  return normalize(left) === normalize(right);
}

export function apiPath(baseUrl, path) {
  const base = baseUrl instanceof URL ? baseUrl : new URL(baseUrl);
  const relativePath = String(path).replace(/^\/+/, "");
  return new URL(relativePath, `${base.toString().replace(/\/+$/, "")}/`);
}

export function targetPath(baseUrl, path) {
  const base = new URL(baseUrl);
  const basePath = base.pathname.replace(/\/+$/, "");
  const suffix = `/${String(path).replace(/^\/+/, "")}`;
  base.pathname = `${basePath}${suffix}`;
  base.search = "";
  base.hash = "";
  return base;
}

function responseMessage(status) {
  return `HTTP ${status}`;
}

export async function requestJson({
  url,
  baseUrl,
  path,
  method = "GET",
  token,
  body,
  requestHeaders = {},
  timeoutMs = DEFAULT_TIMEOUT_MS,
  allowStatuses = [],
  returnMeta = false,
}) {
  const requestUrl = url ? new URL(url) : apiPath(baseUrl, path);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const headers = { accept: "application/json", ...requestHeaders };
  if (body !== undefined) headers["content-type"] = "application/json";
  if (token) headers.authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(requestUrl, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      redirect: "error",
      signal: controller.signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw new RunbookError(`Request timed out: ${method} ${requestUrl.origin}${requestUrl.pathname}`);
    }
    throw new RunbookError(`Request failed: ${method} ${requestUrl.origin}${requestUrl.pathname}`, { cause: error });
  } finally {
    clearTimeout(timeout);
  }

  const responseText = await response.text();
  let payload = null;
  if (responseText) {
    try {
      payload = JSON.parse(responseText);
    } catch {
      if (response.ok) {
        throw new RunbookError(`Expected JSON from ${method} ${requestUrl.origin}${requestUrl.pathname}`);
      }
    }
  }

  if (!response.ok && !allowStatuses.includes(response.status)) {
    throw new RunbookError(`${responseMessage(response.status)} from ${method} ${requestUrl.origin}${requestUrl.pathname}`, {
      status: response.status,
    });
  }
  if (returnMeta) {
    return { status: response.status, headers: response.headers, payload };
  }
  return payload;
}

export function unwrapData(payload) {
  if (payload && typeof payload === "object" && "data" in payload) return payload.data;
  return payload;
}

export function xecurecodeControlBaseUrl() {
  return requiredHttpsBaseUrl(
    "XECURECODE_CONTROL_BASE_URL",
    optionalEnv("XECURECODE_CONTROL_BASE_URL", RUNBOOK_DEFAULTS.xecurecodeControlBaseUrl),
  );
}

export function xecurecodeIngestEndpoint() {
  return requiredHttpsUrl(
    "XECURECODE_ENDPOINT",
    optionalEnv("XECURECODE_ENDPOINT", RUNBOOK_DEFAULTS.xecurecodeIngestEndpoint),
  ).toString();
}

export function renderApiBaseUrl() {
  return requiredHttpsBaseUrl(
    "RENDER_API_BASE_URL",
    optionalEnv("RENDER_API_BASE_URL", RUNBOOK_DEFAULTS.renderApiBaseUrl),
  );
}

export async function getXecurecodeService({ baseUrl, token, serviceId }) {
  const payload = await requestJson({ baseUrl, path: `services/${encodeURIComponent(serviceId)}`, token });
  const service = unwrapData(payload);
  if (!service || typeof service !== "object" || typeof service.id !== "string") {
    throw new RunbookError("XecureCode returned an invalid service response");
  }
  return service;
}

export function assertStagingService(service, { serviceId, serviceName, deployedUrl }) {
  if (service.id !== serviceId) {
    throw new RunbookError("XecureCode service ID did not match the requested service");
  }
  if (service.env !== "STAGING") {
    throw new RunbookError(`Refusing to operate on XecureCode service with env=${service.env ?? "unknown"}; expected STAGING`);
  }
  if (service.name !== serviceName) {
    throw new RunbookError(`XecureCode service name mismatch; expected ${JSON.stringify(serviceName)}`);
  }
  if (deployedUrl && (!service.deployedUrl || !sameUrl(service.deployedUrl, deployedUrl))) {
    throw new RunbookError("XecureCode service deployedUrl does not match the requested staging URL");
  }
}

export async function getRenderService({ baseUrl, token, serviceId }) {
  const payload = await requestJson({ baseUrl, path: `services/${encodeURIComponent(serviceId)}`, token });
  const service = payload?.service ?? unwrapData(payload);
  if (!service || typeof service !== "object" || typeof service.id !== "string") {
    throw new RunbookError("Render returned an invalid service response");
  }
  return service;
}

export function assertRenderService(service, { serviceId, serviceName, environmentId }) {
  if (service.id !== serviceId) {
    throw new RunbookError("Render service ID did not match the requested service");
  }
  if (service.name !== serviceName) {
    throw new RunbookError(`Render service name mismatch; expected ${JSON.stringify(serviceName)}`);
  }
  if (environmentId && service.environmentId !== environmentId) {
    throw new RunbookError("Render service environment ID did not match the expected staging environment");
  }
}

export function renderEnvPath(serviceId, key) {
  return `services/${encodeURIComponent(serviceId)}/env-vars/${encodeURIComponent(key)}`;
}

export function getStagingServiceInputs() {
  return {
    serviceId: requireUuid("XECURECODE_STAGING_SERVICE_ID"),
    serviceName: requiredEnv("XECURECODE_STAGING_SERVICE_NAME"),
    deployedUrl: requiredHttpsUrl("XECURECODE_STAGING_URL").toString(),
  };
}

export function printSafeResult(result) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

export function reportFailure(error) {
  const message = error instanceof Error ? error.message : "Unknown runbook failure";
  process.stderr.write(`[runbook] ${message}\n`);
  process.exitCode = 1;
}
