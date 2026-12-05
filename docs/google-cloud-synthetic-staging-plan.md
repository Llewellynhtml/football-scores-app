# Google Cloud synthetic staging plan

> Phase G5.6.1: application calls use an exact-audience Google ID token in both `Authorization` and `X-Serverless-Authorization`. The private provider cryptographically verifies issuer, audience, expiry, verified email, and caller allowlist. Diagnostics use a distinct test service account; the application identity cannot read them.

Add a new `google-development` policy; do not reuse the CI or Hostinger authorization flag.

- exact allowlisted Google project, Cloud Run service and environment identity
- dedicated literal synthetic credential obtained from Secret Manager
- exact HTTPS origin of a private synthetic-provider Cloud Run service; no redirects, DNS/origin drift or real API-Football hostname
- IAM-authenticated service-to-service request plus required signed/static synthetic response marker
- isolated quota scope prefixed for Google development, with no production records or fallback
- provider service ingress protected; readiness/counters exposed only to the test identity and sanitized
- deterministic per-instance fixture routing and bounded counter reset for acceptance tests

Contract tests must reject real origins, redirects, missing/malformed marker, shared quota scopes, production credentials, unauthorized resource identity and any fallback. The provider and app deploy separately; a failed provider policy prevents app startup or test execution.

Implemented G5 contract names are `GOOGLE_CLOUD_SYNTHETIC_AUTHORISED`, exact project/service approval pairs, exact audience/origin, `gcp-development-synthetic-*` credentials and `gcp-dev-*` quota scopes. IAM identity-token acquisition remains outside the policy function and is locally mocked; no Google token is obtained in G5. A future private provider service must keep shared counters in one authoritative service/store, never per application instance, and restrict readiness/reset/diagnostics to its test identity.

No real API-Football request is allowed in synthetic staging.
