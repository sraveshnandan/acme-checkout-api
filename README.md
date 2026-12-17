# Acme Checkout API

Small Express API and React operations console used to validate the XecureCode Node SDK against a deployed XecureCode environment and a Render-hosted service.

## Local run

```bash
npm install
npm run build:web
cp .env.example .env
npm test
npm start
```

The fixture is useful without credentials for health and API smoke tests. Set `XECURECODE_API_KEY` and `XECURECODE_SERVICE_ID` to enable telemetry capture. Keep both values local or in Render protected environment variables; neither belongs in source control.

## Routes

- `GET /health` — Render health check; never emits a test failure.
- `GET /api/ok` — normal request with an `x-request-id` correlation header.
- `GET /api/status` — safe runtime and failure-injection metadata.
- `POST /api/checkout` — normal checkout or a selected failure scenario.
- `GET /api/fail?kind=database|dependency|validation|auth|network|critical` — raises one deterministic error and returns a sanitized 500 response. The SDK Express middleware captures it.
- `GET /api/fail/burst?count=5&kind=database` — captures a bounded burst (maximum 10) with one stable fingerprint, flushes it, and returns 202. The response reports `telemetry: "sent"`, `"failed"`, or `"disabled"`.

## Render configuration

`render.yaml` defines the web service and health check. In Render, set these values as protected environment variables; they must never be committed:

- `XECURECODE_API_KEY` — an ingest-scoped key for this service.
- `XECURECODE_SERVICE_ID` — the service created in the XecureCode dashboard.

The service uses `https://api.xecurecode.in/api/v1/ingest` by default. The app does not include rollback credentials or deployment mutation code.

The root page is a minimal React operations console. It can run a normal checkout, trigger each deterministic failure category, send a bounded burst, and inspect the returned request IDs.

## Test sequence

1. Confirm `/health` and `/api/ok` are healthy.
2. Generate one `database` failure and record its `x-request-id`. The same value is included in the event request context as `x-request-id`.
3. Generate a bounded burst of the same kind and confirm the response says `telemetry: "sent"` to exercise occurrence grouping.
4. Inspect the service events/case/RCA in XecureCode using the service, release, commit SHA, fingerprint, and correlation ID.
5. Resolve or reset the test case through the normal dashboard workflow. Do not dispatch a production rollback from this fixture without an explicit approval and a disposable target.

## Staging provisioning and E2E runbook

The executable staging workflow is documented in [`docs/staging-e2e-runbook.md`](docs/staging-e2e-runbook.md). It provides:

- `npm run provision:staging` — create or validate an exact `STAGING` XecureCode service.
- `npm run configure:render` — set the fixture's Render variables through the per-variable API without replacing unrelated variables.
- `npm run e2e:staging` — verify the baseline, raise one failure, and poll for its correlated event and case. RCA remains an explicit dashboard step.
- `npm run cleanup:staging` — remove the disposable XecureCode service, with explicit confirmation; Render service deletion is never performed.

All control-plane tokens and ingest keys are supplied at runtime through environment variables. The provisioning script deliberately does not create or print an ingest key; create a short-lived ingest-only key in the XecureCode dashboard and pass it as `XECURECODE_API_KEY`.
