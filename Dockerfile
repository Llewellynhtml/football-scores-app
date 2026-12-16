# syntax=docker/dockerfile:1.7
FROM node:22.17.1-bookworm-slim AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

FROM dependencies AS builder
ARG SOURCE_REVISION=local
ENV NEXT_TELEMETRY_DISABLED=1 \
    API_FOOTBALL_PROVIDER_MODE=synthetic-loopback \
    MARIADB_ISOLATED_DATABASE=true \
    API_FOOTBALL_BASE_URL=http://127.0.0.1:4310 \
    API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN=http://127.0.0.1:4310 \
    API_FOOTBALL_KEY=integration-test-key \
    API_SPORTS_KEY=integration-test-key \
    FOOTBALL_QUOTA_SCOPE=mariadb-m3-container-build \
    FOOTBALL_PERSISTENCE_ENABLED=false
COPY . .
RUN mkdir -p /app/public && npm run build

FROM node:22.17.1-bookworm-slim AS application
ARG SOURCE_REVISION=local
LABEL org.opencontainers.image.title="football-scores-app" \
      org.opencontainers.image.description="Next.js standalone runtime for Football Scores App on Cloud Run" \
      org.opencontainers.image.source="https://github.com/Llewellynhtml/football-scores-app" \
      org.opencontainers.image.revision=$SOURCE_REVISION
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=8080
WORKDIR /app
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs nextjs
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
USER 1001:1001
EXPOSE 8080
CMD ["node", "server.js"]

FROM node:22.17.1-bookworm-slim AS migration
ARG SOURCE_REVISION=local
LABEL org.opencontainers.image.title="football-scores-migration" \
      org.opencontainers.image.description="Private Cloud SQL MySQL 8.4 migration job for Football Scores App" \
      org.opencontainers.image.source="https://github.com/Llewellynhtml/football-scores-app" \
      org.opencontainers.image.revision=$SOURCE_REVISION
ENV NODE_ENV=production
WORKDIR /job
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs migrator
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=1001:1001 scripts/cloud-sql-migrate.mjs ./scripts/cloud-sql-migrate.mjs
COPY --chown=1001:1001 scripts/lib/cloud-sql-hosted-guard.mjs ./scripts/lib/cloud-sql-hosted-guard.mjs
COPY --chown=1001:1001 scripts/lib/mariadb-migrations.mjs ./scripts/lib/mariadb-migrations.mjs
COPY --chown=1001:1001 scripts/lib/sql-migration-plan.mjs ./scripts/lib/sql-migration-plan.mjs
COPY --chown=1001:1001 mariadb/migrations ./mariadb/migrations
COPY --chown=1001:1001 mysql/migrations ./mysql/migrations
USER 1001:1001
CMD ["node", "scripts/cloud-sql-migrate.mjs"]

FROM node:22.17.1-bookworm-slim AS synthetic-provider
ARG SOURCE_REVISION=local
LABEL org.opencontainers.image.title="football-scores-synthetic-provider" \
      org.opencontainers.image.description="Private Google Cloud development synthetic API-Football provider service" \
      org.opencontainers.image.source="https://github.com/Llewellynhtml/football-scores-app" \
      org.opencontainers.image.revision=$SOURCE_REVISION
ENV NODE_ENV=production HOSTNAME=0.0.0.0 PORT=8080
WORKDIR /service
RUN groupadd --system --gid 1001 nodejs && useradd --system --uid 1001 --gid nodejs synthetic
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --chown=1001:1001 scripts/synthetic-provider-service.mjs ./scripts/synthetic-provider-service.mjs
COPY --chown=1001:1001 scripts/lib/synthetic-provider-server.mjs ./scripts/lib/synthetic-provider-server.mjs
COPY --chown=1001:1001 scripts/lib/synthetic-football-dataset.mjs ./scripts/lib/synthetic-football-dataset.mjs
COPY --chown=1001:1001 scripts/lib/google-id-token-verifier.mjs ./scripts/lib/google-id-token-verifier.mjs
USER 1001:1001
EXPOSE 8080
CMD ["node", "scripts/synthetic-provider-service.mjs"]

# CI-only target: exercises the production provider server and authentication
# boundary with ephemeral keys. It is intentionally not a deployment image.
FROM synthetic-provider AS synthetic-provider-ci
COPY --chown=1001:1001 scripts/ci-protected-provider-harness.mjs ./scripts/ci-protected-provider-harness.mjs
CMD ["node", "scripts/ci-protected-provider-harness.mjs"]
