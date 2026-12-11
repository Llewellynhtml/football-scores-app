# Phase G5.6.1 — Google Cloud authentication and container integration hardening

## Scope and status

This phase prepares, but does not deploy, the Google Cloud development environment. No Google Cloud resource, hosted database, Supabase project, or real API-Football endpoint is contacted by these changes.

The application acquires a Google-signed ID token for the exact synthetic-provider audience through Application Default Credentials. Tokens are cached per audience, refreshed before expiry, deduplicated during concurrent refresh, and obtained under a bounded timeout. Both `Authorization` and `X-Serverless-Authorization` carry the intact token; the synthetic API key remains a separate application control. Token failure fails closed.

The synthetic provider cryptographically verifies the token with `google-auth-library`, requiring an approved Google issuer, exact audience, unexpired identity, verified email, and an allowlisted caller service account. Diagnostics require a separate test service account. The production service has no unsigned-token or local bypass mode.

The migration runner verifies its exact service-account email through the fixed Google metadata endpoint before opening a database connection. Environment equality alone is not workload identity evidence.

## CI coverage

The container workflow uses ephemeral RSA keys and a local CA. Its CI harness (`scripts/ci-protected-provider-harness.mjs`) delegates token verification directly to the production `createGoogleIdTokenVerifier()` (returning the verified `LoginTicket` from `verifySignedJwtWithCertsAsync`), ensuring strict expiry (`exp <= now`), issuer, audience, subject, and `email_verified` validation are exercised without modifying production verification code. It exercises missing, genuinely byte-tampered invalid-signature, wrong-audience, wrong-issuer, recently expired (`-10s`, proving rejection within `google-auth-library`'s 300s clock-skew tolerance), long-expired (`-600s`), unauthorized-caller, unverified-email, wrong synthetic credential, and diagnostics role-separation failures while confirming zero accepted fixture increments from rejected calls. The protected load lane uses two production application images and a non-root, CI-only synthetic-provider image containing the real provider server implementation (`Synthetic Home` / `Synthetic Away` strict expectations in `protected-google-ci` mode, distinct from `CI Home` / `CI Away` in loopback mode). Its controlled issuer and metadata emulator are not copied into a production image.

### Isolated CI Metadata Network Topology (G5.6.2)

- **Migration container lane**: Creates an isolated Docker `--internal` bridge network (`football-ci-meta-net`, no external route) and runs the non-root (`1001:1001`) CI-only metadata emulator with `--network-alias metadata.google.internal` and `--sysctl net.ipv4.ip_unprivileged_port_start=80` (`CI_METADATA_ONLY=true`, `CI_METADATA_HOST=0.0.0.0`, `CI_METADATA_PORT=80`). The production migration runner keeps its fixed `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email` endpoint untouched with zero host port 80 binding, zero root execution, and zero egress outside the isolated network. Readiness is verified inside `football-ci-meta-net` before dependent migration containers run.
- **Protected application lane**: Runs the non-root CI-only `football-synthetic-auth-ci:test` container on loopback (`127.0.0.1:4443` HTTPS with local CA + `127.0.0.1:8085` HTTP metadata) with `GCE_METADATA_HOST=127.0.0.1:8085` and `NODE_EXTRA_CA_CERTS` on unmodified production `football-app:test` containers. Because `GCE_METADATA_HOST` is explicitly set, `gcp-metadata` disables secondary host fallback and cannot contact real Google metadata services.

The workflow also checks cold/warm request counts, strict `reconcile=true` provider-status assertions (`available === true`, `plan === "Synthetic-Development"`, separate `statusRequests` increment, zero `fixtureRequests` increment), provider boot identity and counter generation across restart/outage/recovery, runtime-user restrictions, full negative Cloud SQL Unix-socket migration acceptance (missing auth, wrong DB, wrong user, metadata SA mismatch, metadata HTTP 500, missing `Metadata-Flavor`, checksum mismatch, lock contention, partial-DDL divergence, and zero dangling migrator sessions), genuine 1,500 ms delayed in-flight `SIGTERM` termination (`inFlightRequests >= 1`, exit code `0`, `!= 137`), and production image contents. TLS verification remains enabled.

## Remaining execution boundary

Local static and unit verification cannot prove Docker behavior because the local Docker daemon is unavailable. The updated GitHub Actions workflow must complete successfully before Google Cloud deployment readiness can be declared. Hosted IAM bindings, Cloud Run ingress, service-to-service invocation, Secret Manager access, VPC connectivity, and Cloud SQL behavior remain deployment-time acceptance items.

## Security invariants

- No credentials or token fixtures are committed.
- The CI issuer, private key, local CA, and tokens are ephemeral runner data.
- Production images contain neither the CI harness nor test credentials.
- Development and production projects, databases, service accounts, secrets, audiences, and provider origins remain separate.
- Database constraints, migration checksums, origin validation, redirect refusal, and bounded timeouts remain enforced.
