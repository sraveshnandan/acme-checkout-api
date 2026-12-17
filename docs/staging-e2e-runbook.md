# Node SDK staging E2E runbook

This runbook provisions a disposable `STAGING` service in XecureCode, configures the already-created Render web service, verifies the fixture baseline, raises one deterministic failure, polls for the resulting event and case, and cleans up the XecureCode service.

It is intentionally environment-driven. Do not put a control token, Render API key, or XecureCode ingest key in this repository, `render.yaml`, shell history, CI logs, or a committed `.env` file.

## Safety boundary

The scripts fail closed when required credentials, IDs, names, or URLs are absent. Before any destructive action they verify:

- the XecureCode service ID, exact name, and `env=STAGING`;
- the configured XecureCode `deployedUrl` matches the requested HTTPS staging URL;
- the Render service ID and exact expected service name;
- optional `RENDER_STAGING_ENVIRONMENT_ID`, when supplied, matches the Render service;
- cleanup confirmation values are exact.

The control-plane token is separate from the fixture's ingest-only API key. The provisioning script does not generate, print, or persist an ingest key. Create a short-lived key with only the `ingest` scope in the XecureCode dashboard and expose it only as `XECURECODE_API_KEY` when configuring Render.

The scripts use the XecureCode control API at `https://api.xecurecode.in/api/v1` and the Render API at `https://api.render.com/v1` by default. Override either base URL only with an HTTPS URL.

## Required environment

Set these in the shell or secret manager that runs the commands. Values are shown as names only.

| Variable | Required by | Purpose |
| --- | --- | --- |
| `XECURECODE_CONTROL_TOKEN` | all commands | Owner-authorized XecureCode control-plane bearer token; never use the Render or ingest key here. |
| `XECURECODE_STAGING_SERVICE_NAME` | all commands | Exact disposable service name. |
| `XECURECODE_STAGING_URL` | all commands | HTTPS URL of the Render fixture, for example its `onrender.com` URL. |
| `XECURECODE_STAGING_SERVICE_ID` | configure, E2E, cleanup | Service ID emitted by provisioning. |
| `XECURECODE_API_KEY` | configure | Short-lived XecureCode ingest-only key for the staging service. |
| `XECURECODE_STAGING_RELEASE` | configure | Non-secret release label for the staging deploy. |
| `RENDER_API_KEY` | configure; cleanup with Render cleanup | Render API key with the narrowest service environment-variable permissions needed. |
| `RENDER_SERVICE_ID` | configure; cleanup with Render cleanup | Existing Render web service ID. |
| `RENDER_STAGING_SERVICE_NAME` | configure; cleanup with Render cleanup | Exact Render service name used as the safety check. |

Optional settings:

- `XECURECODE_CONTROL_BASE_URL` — control API base URL; defaults to the official API URL.
- `XECURECODE_ENDPOINT` — ingest endpoint; defaults to `https://api.xecurecode.in/api/v1/ingest`.
- `RENDER_API_BASE_URL` — Render API base URL; defaults to `https://api.render.com/v1`.
- `RENDER_STAGING_ENVIRONMENT_ID` — if set, the scripts require the Render service to belong to this environment.
- `XECURECODE_FAILURE_KIND` — `database`, `dependency`, `validation`, `auth`, `network`, or `critical`; defaults to `database`.
- `XECURECODE_POLL_TIMEOUT_MS` — polling timeout from 5,000 to 600,000 milliseconds; defaults to `120000`.
- `XECURECODE_POLL_INTERVAL_MS` — polling interval from 250 to 30,000 milliseconds; defaults to `2000`.

## Provision

1. Deploy the repository's Render web service from [`render.yaml`](../render.yaml), or point the commands at an existing disposable Render service. The blueprint keeps secret values as `sync: false` placeholders.

2. Export the non-secret identifiers and supply the control token through your secret manager. For example:

   ```bash
   export XECURECODE_CONTROL_TOKEN='...'
   export XECURECODE_STAGING_SERVICE_NAME='xecurecode-node-sdk-e2e-staging'
   export XECURECODE_STAGING_URL='https://your-staging-service.onrender.com'
   export RENDER_SERVICE_ID='...'
   export RENDER_STAGING_SERVICE_NAME='xecurecode-node-sdk-e2e'
   export XECURECODE_STAGING_RELEASE='render-staging'
   ```

3. Create or validate the exact staging service:

   ```bash
   npm ci
   npm run provision:staging
   ```

   If no matching exact name and `STAGING` environment exists, the script creates one with a public health URL, `MANUAL` deployment type, and automatic rollback disabled. It prints the service ID and no secret. Export the emitted ID as `XECURECODE_STAGING_SERVICE_ID`.

4. In the XecureCode dashboard, create a short-lived ingest-only API key for that service. Export it only in the process that configures Render:

   ```bash
   export XECURECODE_API_KEY='...'
   ```

## Configure Render

Run:

```bash
npm run configure:render
```

The script first verifies the Render service ID/name, then updates only these direct service variables:

`NODE_ENV`, `SERVICE_NAME`, `RELEASE`, `XECURECODE_ENDPOINT`, `XECURECODE_DEBUG`, `XECURECODE_SERVICE_ID`, and `XECURECODE_API_KEY`.

It uses Render's single-variable endpoint, so unrelated service variables are not replaced. The Render API does not deploy automatically after an environment-variable update; deploy the intended staging commit from Render, then wait for `/health` to report `telemetry: enabled`.

References: [Render environment variables](https://render.com/docs/configure-environment-variables), [Render service environment-variable API](https://api-docs.render.com/reference/update-env-var).

## Baseline, failure, and polling

Run:

```bash
npm run e2e:staging
```

The runner:

1. fetches and validates the XecureCode service metadata;
2. checks `GET /health` and `GET /api/ok`;
3. calls exactly one bounded failure route, defaulting to `/api/fail?kind=database`;
4. sends a nonce challenge to `/health` and validates the matching full commit in both attestation headers and JSON;
5. polls XecureCode events for the matching service, request URL, time window, returned `x-request-id` correlation header, commit SHA, and release;
6. polls cases for the event fingerprint; and
7. prints only non-secret evidence IDs, the request ID, case status, and occurrence count.

The command exits non-zero if telemetry is disabled, the baseline is unhealthy, the failure envelope is unexpected, or the event/case does not appear before the timeout. It does not resolve cases or dispatch rollbacks.

RCA is deliberately not generated by this runner. After the event and case are confirmed, request RCA through the normal owner/admin dashboard workflow and verify the resulting report reaches its terminal status, including its root-cause evidence and any commit-diff correlation. This keeps the automated run free of an implicit LLM-costing mutation and makes the RCA step explicit.

## Cleanup

Cleanup deletes the verified disposable XecureCode service and its event/case graph. It never deletes the Render web service. Because service deletion is destructive, provide both the exact service checks and the confirmation:

```bash
export XECURECODE_CLEANUP_CONFIRM='DELETE-STAGING-XECURECODE-SERVICE'
npm run cleanup:staging
```

To also remove only `XECURECODE_API_KEY` and `XECURECODE_SERVICE_ID` from the verified Render service, opt in explicitly:

```bash
export CLEANUP_RENDER_ENV='true'
export RENDER_CLEANUP_CONFIRM='REMOVE-STAGING-ENV'
npm run cleanup:staging
```

If the XecureCode service is retained for inspection, do not run cleanup; resolve the test case through the dashboard instead. Never point these commands at a production service or production Render service name.
