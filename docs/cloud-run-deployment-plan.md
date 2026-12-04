# Cloud Run deployment plan

No deployment is authorized by this document.

## Required code/config work

- Set Next.js `output: "standalone"` and verify the standalone bundle contains runtime dependencies.
- Add a multi-stage Node 22 container build and `.dockerignore`; run as a non-root user.
- Start `server.js` with `HOSTNAME=0.0.0.0` and the Cloud Run-provided `PORT`.
- Add a shallow liveness endpoint and a non-secret readiness check that performs a bounded DB ping.
- Add Cloud SQL Unix-socket configuration and keep pool maximum five.
- Emit structured JSON logs with request/correlation IDs; never log secrets/provider keys.
- Handle `SIGTERM`: stop accepting work, allow bounded in-flight completion and close the pool.

## Proposed development deployment

`europe-west1`; 1 vCPU; 512 MiB; request-based CPU; concurrency 20; min instances 0; max instances 3; timeout 30 seconds; startup probe on `/api/health`; Cloud SQL attachment `<PROJECT>:<REGION>:<INSTANCE>`; dedicated app service account.

Build in GitHub Actions after tests, authenticate through Workload Identity Federation, push an immutable commit-SHA tag to Artifact Registry, and deploy only through an explicitly approved environment. Do not grant GitHub a static service-account key or production deploy permission.

## Validation

Test container startup, PORT binding, image size, non-root execution, health probes, missing-secret failure, socket failure, graceful termination, max-instance connection budget and scale-to-zero restart. Cloud Run is stateless: no correctness may depend on local files, memory cache or a particular instance.

See [Cloud Run container deployment](https://cloud.google.com/run/docs) and [Cloud Run pricing](https://cloud.google.com/run/pricing).
