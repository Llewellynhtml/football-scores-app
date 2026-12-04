# Cloud Run deployment plan

G4 specifies implementation only; no image is built or pushed.

## Container specification

- set Next.js `output: "standalone"`
- multi-stage Node.js 22 build with `npm ci`; copy standalone server, `.next/static` and `public`
- final image runs as non-root with minimal runtime files and immutable digest/tag metadata
- honor `PORT`, bind `0.0.0.0`, expose a dependency-light startup endpoint and a readiness endpoint that reports only sanitized state
- `.dockerignore` excludes `.env*` except reviewed examples, `.git`, build/test reports, credentials and local artifacts
- handle SIGTERM: stop accepting work, bound graceful completion, close the MySQL pool, then exit nonzero on timeout
- structured logs exclude secrets, provider payloads/account data and raw database URLs

Use the same base image with explicit app and job entry points, or separately minimized images if the resulting attack surface is smaller. Images are referenced by digest for jobs/deployment.

## Verification

CI builds without real provider configuration; runs as non-root; checks port/bind, health/readiness, signal shutdown and pool closure; scans image/dependencies; asserts excluded files are absent; starts two containers against disposable MySQL and the loopback synthetic provider. Deployment remains an approval-gated workflow using WIF.
