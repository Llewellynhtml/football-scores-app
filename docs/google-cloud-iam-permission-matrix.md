# Google Cloud IAM permission matrix

> Phase G5.6.1 invariant: the application service account receives only synthetic-provider invocation and runtime data permissions. The migration service account is independently verified through Google metadata and is not accepted solely from environment configuration. Synthetic diagnostics belong to a separate test identity.

Use groups for humans and dedicated service accounts for workloads. Never grant workload Owner/Editor or create long-lived keys.

| Principal | Minimum intended access |
|---|---|
| human administrator | project IAM/resource administration through an approved admin group; not routine runtime identity |
| billing administrator | billing account budgets/usage; no application deployment or secret payload access |
| GitHub deployment | WIF principal restricted by repository, branch/environment; impersonate deploy SA; Artifact Registry writer, Cloud Run deploy/update, service-account user only on approved runtime SAs |
| app runtime | Cloud SQL Client, log writer, access to only runtime DB/provider secrets, Firebase read only if required |
| migration job | Cloud SQL Client, job log writer, only migration DB secret |
| ingestion job | Cloud SQL Client, job log writer, runtime DB and provider secrets; Cloud Run invoker only where needed |
| maintenance job | Cloud SQL Client, job log writer, maintenance DB secret; no provider secret |
| Firebase publisher | Cloud SQL Client, job log writer, publisher DB secret and narrowly scoped Firebase Admin capability |

Secret access is granted on individual secrets, not project-wide. Database grants enforce separation even if IAM is misconfigured. GitHub uses OIDC Workload Identity Federation and short-lived credentials. Reference: [deployment pipeline WIF](https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines).
