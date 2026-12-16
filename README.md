# XecureCode Node SDK end-to-end fixture

Small Express API used to validate the XecureCode Node SDK against a deployed XecureCode environment and a Render-hosted service.

## Local run

```bash
npm install
cp .env.example .env
npm test
npm start
```

The fixture is useful without credentials for health and API smoke tests. Set `XECURECODE_API_KEY` and `XECURECODE_SERVICE_ID` to enable telemetry capture. Keep both values local or in Render protected environment variables; neither belongs in source control.

## Routes

- `GET /health` — Render health check; never emits a test failure.
- `GET /api/ok` — normal request with an `x-request-id` correlation header.
- `GET /api/status` — safe runtime and failure-injection metadata.
- `GET /api/fail?kind=database|dependency|validation|auth|network|critical` — raises one deterministic error and returns a sanitized 500 response. The SDK Express middleware captures it.
- `GET /api/fail/burst?count=5&kind=database` — captures a bounded burst (maximum 10) with one stable fingerprint, flushes it, and returns 202. The response reports `telemetry: "sent"`, `"failed"`, or `"disabled"`.

## Render configuration

`render.yaml` defines the web service and health check. In Render, set these values as protected environment variables; they must never be committed:

- `XECURECODE_API_KEY` — an ingest-scoped key for this service.
- `XECURECODE_SERVICE_ID` — the service created in the XecureCode dashboard.

The service uses `https://api.xecurecode.in/api/v1/ingest` by default. The app does not include rollback credentials or deployment mutation code.

## Test sequence

1. Confirm `/health` and `/api/ok` are healthy.
2. Generate one `database` failure and record its `x-request-id`. The same value is included in the event request context as `x-request-id`.
3. Generate a bounded burst of the same kind and confirm the response says `telemetry: "sent"` to exercise occurrence grouping.
4. Inspect the service events/case/RCA in XecureCode using the service, release, commit SHA, fingerprint, and correlation ID.
5. Resolve or reset the test case through the normal dashboard workflow. Do not dispatch a production rollback from this fixture without an explicit approval and a disposable target.
