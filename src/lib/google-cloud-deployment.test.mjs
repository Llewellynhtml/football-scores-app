import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { generateKeyPairSync, sign } from "node:crypto";
import test from "node:test";
import yaml from "js-yaml";
import { OAuth2Client } from "google-auth-library";
import {
  hashResourceIdentity,
  requireApprovedCloudSqlMigration,
  verifyCloudSqlDatabaseIdentity,
  verifyCloudSqlMigrationSession,
} from "../../scripts/lib/cloud-sql-hosted-guard.mjs";
import { readGoogleWorkloadIdentity, runCloudSqlMigration } from "../../scripts/cloud-sql-migrate.mjs";
import { createGoogleIdTokenVerifier } from "../../scripts/lib/google-id-token-verifier.mjs";
import { buildCiTokenFixtures, createCiTokenIssuer, createControlledCiGoogleVerifier, tamperSignature } from "../../scripts/ci-protected-provider-harness.mjs";
import { createSyntheticProviderServer, validateSyntheticProviderServiceConfig } from "../../scripts/lib/synthetic-provider-server.mjs";
import { assertSyntheticFixtureResponse, resolveLoadMockExpectations } from "../../scripts/load-test-mariadb.mjs";
import { sanitizedUnitTestEnvironment } from "../../scripts/lib/unit-test-environment.mjs";
import { reconcileProviderStatus } from "./football-provider-status.ts";
import { syntheticProviderPolicy, verifySyntheticDispatch, verifySyntheticResponse } from "./football-synthetic-provider.ts";
import { verifySyntheticInvokerClaims } from "./google-synthetic-identity.ts";
import { createGoogleIdTokenManager, providerRequestHeaders } from "./google-cloud-auth.ts";
import { formatStructuredLog, sanitizeLogFields } from "./structured-log.ts";
import { createNodeShutdownHandler } from "./node-lifecycle.ts";

const migrationEnvironment = {
  CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED: "true",
  GOOGLE_CLOUD_PROJECT: "football-scores-dev",
  CLOUD_SQL_APPROVED_PROJECT: "football-scores-dev",
  INSTANCE_CONNECTION_NAME: "football-scores-dev:europe-west1:football-sql-dev",
  CLOUD_SQL_APPROVED_INSTANCE: "football-scores-dev:europe-west1:football-sql-dev",
  INSTANCE_UNIX_SOCKET: "/cloudsql/football-scores-dev:europe-west1:football-sql-dev",
  MYSQL_CONNECTION_MODE: "cloudsql-unix",
  MYSQL_DATABASE: "football_scores_dev_g6",
  CLOUD_SQL_APPROVED_DATABASE: "football_scores_dev_g6",
  CLOUD_RUN_JOB: "football-migration-dev",
  CLOUD_SQL_APPROVED_MIGRATION_JOB: "football-migration-dev",
  CLOUD_RUN_TASK_COUNT: "1",
  CLOUD_RUN_TASK_INDEX: "0",
  CLOUD_SQL_MIGRATION_SERVICE_ACCOUNT: "migrator@football-scores-dev.iam.gserviceaccount.com",
  CLOUD_SQL_APPROVED_MIGRATION_SERVICE_ACCOUNT: "migrator@football-scores-dev.iam.gserviceaccount.com",
  DATABASE_PROVIDER: "mysql",
  SQL_DATABASE_ENGINE: "mysql",
  MYSQL_USER: "football_migrator",
  MYSQL_PASSWORD: "synthetic-test-only-password",
  CLOUD_SQL_EXPECTED_MIGRATION_USER: "football_migrator",
};

const googleSyntheticEnvironment = {
  GOOGLE_CLOUD_SYNTHETIC_AUTHORISED: "true",
  GOOGLE_CLOUD_PROJECT: "football-scores-dev",
  GOOGLE_CLOUD_APPROVED_PROJECT: "football-scores-dev",
  K_SERVICE: "football-app-dev",
  GOOGLE_CLOUD_APPROVED_SERVICE: "football-app-dev",
  GOOGLE_CLOUD_SYNTHETIC_AUDIENCE: "https://synthetic.example.test",
  API_FOOTBALL_PROVIDER_MODE: "synthetic-https",
  API_FOOTBALL_BASE_URL: "https://synthetic.example.test/",
  API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: "https://synthetic.example.test",
  API_FOOTBALL_KEY: "gcp-development-synthetic-test",
  FOOTBALL_QUOTA_SCOPE: "gcp-dev-fixtures",
};

test("hosted migration requires matching project, instance, job, database, user, service account, and socket identities", () => {
  const target = requireApprovedCloudSqlMigration(migrationEnvironment);
  assert.equal(target.database, "football_scores_dev_g6");
  assert.equal(target.projectHash, hashResourceIdentity("football-scores-dev"));
  assert.equal(target.instanceHash, hashResourceIdentity("football-scores-dev:europe-west1:football-sql-dev"));

  for (const change of [
    { GOOGLE_CLOUD_PROJECT: "wrong-project" },
    { INSTANCE_UNIX_SOCKET: "/cloudsql/wrong" },
    { CLOUD_RUN_JOB: "wrong-job" },
    { MYSQL_DATABASE: "production", CLOUD_SQL_APPROVED_DATABASE: "production" },
    { CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED: "false" },
    { MARIADB_ISOLATED_DATABASE: "true" },
    { MARIADB_HOSTED_STAGING_AUTHORISED: "true" },
    { MYSQL_HOST: "127.0.0.1" },
    { MYSQL_PORT: "3306" },
    { SUPABASE_URL: "https://forbidden.example" },
    { CLOUD_RUN_TASK_COUNT: "2" },
    { CLOUD_RUN_TASK_INDEX: "1" },
    { MYSQL_USER: "other_user" },
    { MYSQL_USER: "root", CLOUD_SQL_EXPECTED_MIGRATION_USER: "root" },
    { CLOUD_SQL_MIGRATION_SERVICE_ACCOUNT: "other@football-scores-dev.iam.gserviceaccount.com" },
    { CLOUD_SQL_MIGRATION_TIMEOUT_MS: "500" },
    { CLOUD_SQL_MIGRATION_TIMEOUT_MS: "9999999" },
  ]) {
    assert.throws(() => requireApprovedCloudSqlMigration({ ...migrationEnvironment, ...change }));
  }
});

test("hosted migration verifies MySQL 8.4, selected database, migration user, and session settings", () => {
  const target = requireApprovedCloudSqlMigration(migrationEnvironment);
  assert.doesNotThrow(() => verifyCloudSqlDatabaseIdentity(target, {
    selected_database: target.database,
    version: "8.4.7",
    version_comment: "MySQL Community Server",
    authenticated_user: "football_migrator@localhost",
  }));
  assert.throws(() => verifyCloudSqlDatabaseIdentity(target, {
    selected_database: target.database,
    version: "8.0.40",
    version_comment: "MySQL",
    authenticated_user: "football_migrator@%",
  }), /MySQL 8\.4/);
  assert.throws(() => verifyCloudSqlDatabaseIdentity(target, {
    selected_database: target.database,
    version: "8.4.7-MariaDB",
    version_comment: "MariaDB Server",
    authenticated_user: "football_migrator@%",
  }), /MySQL 8\.4/);
  assert.throws(() => verifyCloudSqlDatabaseIdentity(target, {
    selected_database: target.database,
    version: "8.4.7",
    version_comment: "MySQL",
    authenticated_user: "root@%",
  }), /user identity/);

  assert.doesNotThrow(() => verifyCloudSqlMigrationSession({
    time_zone: "+00:00",
    isolation_level: "READ-COMMITTED",
    sql_mode: "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION",
    lock_wait: 5,
  }));
  assert.throws(() => verifyCloudSqlMigrationSession({
    time_zone: "SYSTEM",
    isolation_level: "REPEATABLE-READ",
    sql_mode: "",
    lock_wait: 50,
  }), /session settings/);
});

function createMockMigrationConnection({ lockAcquired = 1, simulatePartialDdlOnStep = -1, initialHistory = [], initialTables = [] } = {}) {
  const tables = new Set(initialTables);
  const history = [...initialHistory];
  let releasedLock = false;
  let ended = false;
  let ddlCount = 0;

  const tablesAfterStep = [
    ["schema_migrations"],
    ["football_api_attempts", "football_api_usage_daily", "football_cache_leases", "football_provider_cache", "football_quota_locks", "schema_migrations"],
    ["football_api_attempts", "football_api_usage_daily", "football_cache_leases", "football_maintenance_runs", "football_provider_cache", "football_quota_locks", "schema_migrations"],
  ];

  const connection = {
    async query(sql) {
      if (sql.includes("SELECT DATABASE() selected_database")) {
        return [[{
          selected_database: migrationEnvironment.MYSQL_DATABASE,
          version: "8.4.7",
          version_comment: "MySQL Community Server",
          authenticated_user: "football_migrator@localhost",
        }]];
      }
      if (sql.includes("SELECT @@session.time_zone")) {
        return [[{
          time_zone: "+00:00",
          isolation_level: "READ-COMMITTED",
          sql_mode: "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION",
          lock_wait: 5,
        }]];
      }
      if (sql.startsWith("SET SESSION ")) return [[]];
      const stepIndex = history.length;
      ddlCount += 1;
      for (const table of tablesAfterStep[stepIndex] ?? []) tables.add(table);
      if (simulatePartialDdlOnStep === stepIndex) tables.add("unexpected_partial_ddl_table");
      return [[]];
    },
    async execute(sql, params = []) {
      if (sql.startsWith("SELECT GET_LOCK")) return [[{ acquired: lockAcquired }]];
      if (sql.startsWith("SELECT RELEASE_LOCK")) {
        releasedLock = true;
        return [[{ released: 1 }]];
      }
      if (sql.includes("FROM information_schema.TABLES")) {
        return [[...[...tables].sort().map((tableName) => ({ tableName }))]];
      }
      if (sql === "SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version") {
        return [[...history]];
      }
      if (sql === "SELECT checksum_sha256 FROM schema_migrations WHERE version=?") {
        const found = history.find((item) => item.version === params[0]);
        return [found ? [{ checksum_sha256: found.checksum_sha256 }] : []];
      }
      if (sql.startsWith("INSERT INTO schema_migrations")) {
        history.push({ version: params[0], checksum_sha256: params[1] });
        return [[]];
      }
      throw new Error(`Unexpected mock SQL: ${sql}`);
    },
    async end() {
      ended = true;
    },
  };

  return {
    connection,
    state: () => ({ tables: [...tables].sort(), history: [...history], releasedLock, ended, ddlCount }),
  };
}

test("hosted migration runner executes fresh plan, reruns idempotently, sanitizes logs, and cleans up safely", async () => {
  const readWorkloadIdentity = async () => ({ serviceAccount: migrationEnvironment.CLOUD_SQL_MIGRATION_SERVICE_ACCOUNT });
  const freshMock = createMockMigrationConnection();
  const logs = [];
  const firstRun = await runCloudSqlMigration({
    env: migrationEnvironment,
    createConnection: async () => freshMock.connection,
    log: (record) => logs.push(record),
    errorLog: (record) => logs.push(record),
    readWorkloadIdentity,
  });

  assert.equal(firstRun.appliedCount, 3);
  assert.equal(firstRun.unchangedCount, 0);
  assert.equal(freshMock.state().releasedLock, true);
  assert.equal(freshMock.state().ended, true);
  assert.equal(freshMock.state().ddlCount, 3);
  assert.equal(freshMock.state().history[0].version, "001_schema_migrations.mysql.sql");
  const serializedLogs = JSON.stringify(logs);
  assert.doesNotMatch(serializedLogs, /synthetic-test-only-password/);
  assert.match(serializedLogs, new RegExp(hashResourceIdentity("football-scores-dev")));

  const rerunMock = createMockMigrationConnection({
    initialHistory: freshMock.state().history,
    initialTables: freshMock.state().tables,
  });
  const secondRun = await runCloudSqlMigration({
    env: migrationEnvironment,
    createConnection: async () => rerunMock.connection,
    log: () => undefined,
    errorLog: () => undefined,
    readWorkloadIdentity,
  });
  assert.equal(secondRun.appliedCount, 0);
  assert.equal(secondRun.unchangedCount, 3);
  assert.equal(rerunMock.state().ddlCount, 0);
  assert.equal(rerunMock.state().releasedLock, true);
  assert.equal(rerunMock.state().ended, true);
});

test("hosted migration runner rejects concurrent lock contention and detects partial-DDL divergence", async () => {
  const readWorkloadIdentity = async () => ({ serviceAccount: migrationEnvironment.CLOUD_SQL_MIGRATION_SERVICE_ACCOUNT });
  const lockedMock = createMockMigrationConnection({ lockAcquired: 0 });
  await assert.rejects(() => runCloudSqlMigration({
    env: migrationEnvironment,
    createConnection: async () => lockedMock.connection,
    log: () => undefined,
    errorLog: () => undefined,
    readWorkloadIdentity,
  }), /migration lock/);
  assert.equal(lockedMock.state().releasedLock, false);
  assert.equal(lockedMock.state().ended, true);

  const partialDdlMock = createMockMigrationConnection({ simulatePartialDdlOnStep: 1 });
  await assert.rejects(() => runCloudSqlMigration({
    env: migrationEnvironment,
    createConnection: async () => partialDdlMock.connection,
    log: () => undefined,
    errorLog: () => undefined,
    readWorkloadIdentity,
  }), /schema state does not match/);
  assert.equal(partialDdlMock.state().releasedLock, true);
  assert.equal(partialDdlMock.state().ended, true);
});

test("Google development synthetic mode is strictly resource-bound and blocks omitted identities and cross-env credentials", () => {
  const policy = syntheticProviderPolicy(googleSyntheticEnvironment);
  assert.equal(policy?.environment, "google-development");
  assert.doesNotThrow(() => verifySyntheticDispatch(new URL("https://synthetic.example.test/fixtures"), googleSyntheticEnvironment.API_FOOTBALL_KEY, policy));
  assert.doesNotThrow(() => verifySyntheticResponse(new Response("{}", { headers: { "x-football-synthetic": "true" } }), policy));

  // Omitted project or service must never pass via undefined === undefined
  const withoutProject = { ...googleSyntheticEnvironment };
  delete withoutProject.GOOGLE_CLOUD_PROJECT;
  delete withoutProject.GOOGLE_CLOUD_APPROVED_PROJECT;
  assert.throws(() => syntheticProviderPolicy(withoutProject), /resource identity/);

  const withoutService = { ...googleSyntheticEnvironment };
  delete withoutService.K_SERVICE;
  delete withoutService.GOOGLE_CLOUD_APPROVED_SERVICE;
  assert.throws(() => syntheticProviderPolicy(withoutService), /resource identity/);

  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, GOOGLE_CLOUD_PROJECT: "wrong" }), /resource identity/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback", API_FOOTBALL_BASE_URL: "http://127.0.0.1:4310/", API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: "http://127.0.0.1:4310", GOOGLE_CLOUD_SYNTHETIC_AUDIENCE: "http://127.0.0.1:4310" }), /synthetic-https/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, MARIADB_HOSTED_STAGING_AUTHORISED: "true" }), /exactly one approved/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, FOOTBALL_QUOTA_SCOPE: "production" }), /isolated quota/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, FOOTBALL_QUOTA_SCOPE: "gcp-dev-" }), /isolated quota/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, API_FOOTBALL_KEY: "gcp-development-synthetic-" }), /dedicated synthetic/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, API_SPORTS_KEY: "gcp-development-synthetic-test" }), /dedicated synthetic/);
  assert.throws(() => syntheticProviderPolicy({ ...googleSyntheticEnvironment, API_FOOTBALL_BASE_URL: "https://v3.football.api-sports.io/", API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: "https://v3.football.api-sports.io", GOOGLE_CLOUD_SYNTHETIC_AUDIENCE: "https://v3.football.api-sports.io" }), /Real API-Football/);

  // Cross-environment credentials fail at dispatch boundary
  assert.throws(() => verifySyntheticDispatch(new URL("https://synthetic.example.test/fixtures"), "integration-test-key", policy), /credential is not approved/);
  assert.throws(() => verifySyntheticDispatch(new URL("https://synthetic.example.test/fixtures"), "hostinger-staging-synthetic-abc", policy), /credential is not approved/);
  assert.throws(() => verifySyntheticResponse(new Response(null, { status: 302, headers: { "x-football-synthetic": "true" } }), policy), /redirects/);
  assert.throws(() => verifySyntheticResponse(new Response("{}", { status: 200, headers: { "x-football-synthetic": "false" } }), policy), /marker/);
});

test("synthetic provider invocation validates token audience separately from its credential", () => {
  const claims = { aud: "https://synthetic.example.test", email: "app@example.iam.gserviceaccount.com", email_verified: true };
  assert.deepEqual(verifySyntheticInvokerClaims(claims, claims.aud, claims.email), { audience: claims.aud, serviceAccount: claims.email });
  assert.throws(() => verifySyntheticInvokerClaims({ ...claims, aud: "https://other.example.test" }, "https://synthetic.example.test", claims.email), /audience/);
  assert.throws(() => verifySyntheticInvokerClaims({ ...claims, email: "other@example.iam.gserviceaccount.com" }, claims.aud, claims.email), /identity/);
  assert.throws(() => verifySyntheticInvokerClaims({ ...claims, email_verified: false }, claims.aud, claims.email), /identity/);
});

test("Google ID token acquisition binds audience, caches safely, deduplicates refresh, and builds both auth headers", async () => {
  let now = 1_700_000_000_000;
  let calls = 0;
  const makeToken = (exp) => `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.signature`;
  const manager = createGoogleIdTokenManager(async (audience) => {
    calls += 1;
    assert.equal(audience, "https://synthetic.example.test");
    await new Promise((resolve) => setTimeout(resolve, 5));
    return makeToken(Math.floor(now / 1000) + 120);
  }, () => now);
  const policy = syntheticProviderPolicy(googleSyntheticEnvironment);
  const [first, second] = await Promise.all([
    providerRequestHeaders(googleSyntheticEnvironment.API_FOOTBALL_KEY, policy, manager),
    providerRequestHeaders(googleSyntheticEnvironment.API_FOOTBALL_KEY, policy, manager),
  ]);
  assert.equal(calls, 1);
  assert.match(first.Authorization, /^Bearer /);
  assert.equal(first.Authorization, first["X-Serverless-Authorization"]);
  assert.deepEqual(first, second);
  now += 70_000;
  await providerRequestHeaders(googleSyntheticEnvironment.API_FOOTBALL_KEY, policy, manager);
  assert.equal(calls, 2);
  const failing = createGoogleIdTokenManager(async () => { throw new Error("ambient credentials unavailable"); });
  await assert.rejects(() => providerRequestHeaders(googleSyntheticEnvironment.API_FOOTBALL_KEY, policy, failing), /ambient credentials/);
  const ordinary = await providerRequestHeaders("real-key-placeholder", null, failing);
  assert.deepEqual(ordinary, { "x-apisports-key": "real-key-placeholder" });
});

test("receiving verifier performs controlled cryptographic signature, issuer, audience and expiry checks", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const audience = "https://synthetic.example.test";
  const now = Math.floor(Date.now() / 1000);
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const issue = (overrides = {}) => {
    const header = encode({ alg: "RS256", kid: "ci-key", typ: "JWT" });
    const payload = encode({ iss: "https://accounts.google.com", aud: audience, sub: "caller-subject", email: "app@football-scores-dev.iam.gserviceaccount.com", email_verified: true, iat: now - 1, exp: now + 300, ...overrides });
    const signingInput = `${header}.${payload}`;
    return `${signingInput}.${sign("RSA-SHA256", Buffer.from(signingInput), privateKey).toString("base64url")}`;
  };
  const cryptoClient = new OAuth2Client();
  const controlledClient = { verifyIdToken: async ({ idToken, audience: expected }) => {
    const ticket = await cryptoClient.verifySignedJwtWithCertsAsync(idToken, { "ci-key": publicKey.export({ type: "spki", format: "pem" }) }, expected, ["https://accounts.google.com", "accounts.google.com"]);
    const payload = typeof ticket.getPayload === "function" ? ticket.getPayload() : ticket;
    return { getPayload: () => payload };
  } };
  const verify = createGoogleIdTokenVerifier(controlledClient, () => now);
  assert.equal((await verify(issue(), audience)).email, "app@football-scores-dev.iam.gserviceaccount.com");
  await assert.rejects(() => verify(issue({ aud: "https://wrong.example.test" }), audience));
  await assert.rejects(() => verify(issue({ iss: "https://evil.example.test" }), audience));
  await assert.rejects(() => verify(issue({ exp: now - 10 }), audience));
  const corrupted = `${issue().slice(0, -2)}xx`;
  await assert.rejects(() => verify(corrupted, audience));
});

test("migration workload identity uses fixed metadata endpoint and fails closed on mismatch or metadata failure", async () => {
  const calls = [];
  const identity = await readGoogleWorkloadIdentity(async (url, options) => {
    calls.push({ url, options });
    return new Response("migrator@football-scores-dev.iam.gserviceaccount.com", { status: 200, headers: { "Metadata-Flavor": "Google" } });
  });
  assert.equal(identity.serviceAccount, migrationEnvironment.CLOUD_SQL_MIGRATION_SERVICE_ACCOUNT);
  assert.equal(calls[0].url, "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email");
  assert.equal(calls[0].options.headers["Metadata-Flavor"], "Google");
  await assert.rejects(() => readGoogleWorkloadIdentity(async () => new Response("no", { status: 500 })), /metadata/);
});

test("protected synthetic-provider service authenticates mocked Google claims and records shared counts across instances", async () => {
  const serviceEnv = {
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
    SYNTHETIC_PROVIDER_API_KEY: "gcp-development-synthetic-local-test",
    SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: "https://synthetic.example.test",
    SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA: "app@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_ALLOWED_TEST_SA: "tester@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_DELAY_MS: "0",
    HOSTNAME: "127.0.0.1",
    PORT: "0",
  };
  assert.throws(() => validateSyntheticProviderServiceConfig({ ...serviceEnv, SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "false" }), /authorization/);
  assert.throws(() => validateSyntheticProviderServiceConfig({ ...serviceEnv, SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: "https://v3.football.api-sports.io" }), /non-provider HTTPS/);

  const mockedTokens = {
    "app-token": { aud: "https://synthetic.example.test", email: "app@football-scores-dev.iam.gserviceaccount.com", email_verified: true },
    "test-token": { aud: "https://synthetic.example.test", email: "tester@football-scores-dev.iam.gserviceaccount.com", email_verified: true },
    "wrong-aud-token": { aud: "https://wrong.example.test", email: "app@football-scores-dev.iam.gserviceaccount.com", email_verified: true },
  };
  const { server } = createSyntheticProviderServer({
    env: serviceEnv,
    verifyIdToken: async (token) => {
      if (!mockedTokens[token]) throw new Error("Unknown token");
      return mockedTokens[token];
    },
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const health = await fetch(`${baseUrl}/__health`);
    assert.equal(health.status, 200);
    assert.equal(health.headers.get("x-football-synthetic"), "true");

    // Unauthenticated and unauthorized calls fail closed
    assert.equal((await fetch(`${baseUrl}/fixtures?date=2026-11-25`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/__stats`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer app-token" } })).status, 403);
    assert.equal((await fetch(`${baseUrl}/fixtures?date=2026-11-25`, {
      headers: { authorization: "Bearer wrong-aud-token", "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY },
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/fixtures?date=2026-11-25`, {
      headers: { authorization: "Bearer app-token", "x-apisports-key": "wrong-key" },
    })).status, 401);

    // Two independent application instances share deterministic counts
    for (const instanceId of ["app-instance-a", "app-instance-b"]) {
      const response = await fetch(`${baseUrl}/fixtures?date=2026-11-25`, {
        headers: {
          authorization: "Bearer app-token",
          "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY,
          "x-football-instance-id": instanceId,
        },
        redirect: "manual",
      });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get("x-football-synthetic"), "true");
      const payload = await response.json();
      assert.equal(payload.results, 1);
      assert.equal(payload.response[0].fixture.id, 990001);
    }

    const statsResponse = await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } });
    assert.equal(statsResponse.status, 200);
    const stats = await statsResponse.json();
    assert.equal(stats.totalRequests, 2);
    assert.equal(stats.fixtureRequests, 2);
    assert.equal(stats.statusRequests, 0);
    assert.equal(stats.otherRequests, 0);
    assert.equal(stats.inFlightRequests, 0);
    assert.ok(stats.adminRequests >= 1);
    assert.ok(stats.healthRequests >= 1);
    assert.match(stats.bootIdentity, /^[0-9a-f-]{36}$/i);
    const originalGeneration = stats.counterGeneration;
    assert.equal(stats.requests["/fixtures?date=2026-11-25"], 2);
    assert.deepEqual(stats.byInstance, { "app-instance-a": 1, "app-instance-b": 1 });

    // Status reconciliation increments statusRequests separately without touching fixtureRequests
    const statusResponse = await fetch(`${baseUrl}/status`, {
      headers: {
        authorization: "Bearer app-token",
        "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY,
        "x-football-instance-id": "app-instance-a",
      },
      redirect: "manual",
    });
    assert.equal(statusResponse.status, 200);
    const afterStatus = await (await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } })).json();
    assert.equal(afterStatus.statusRequests, 1);
    assert.equal(afterStatus.fixtureRequests, 2);
    assert.equal(afterStatus.totalRequests, 3);
    assert.equal(afterStatus.bootIdentity, stats.bootIdentity);
    assert.equal(afterStatus.counterGeneration, originalGeneration);

    const resetResponse = await fetch(`${baseUrl}/__reset`, { method: "POST", headers: { authorization: "Bearer test-token" } });
    assert.equal(resetResponse.status, 200);
    const afterReset = await (await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } })).json();
    assert.equal(afterReset.totalRequests, 0);
    assert.equal(afterReset.fixtureRequests, 0);
    assert.equal(afterReset.statusRequests, 0);
    assert.equal(afterReset.bootIdentity, stats.bootIdentity);
    assert.notEqual(afterReset.counterGeneration, originalGeneration);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("load harness enforces strict mode-specific fixture expectations and rejects unsupported modes", () => {
  const loopback = resolveLoadMockExpectations({});
  assert.equal(loopback.mode, "loopback");
  assert.equal(loopback.expectedHomeName, "CI Home");
  assert.equal(loopback.expectedAwayName, "CI Away");
  assert.doesNotThrow(() => assertSyntheticFixtureResponse(true, {
    ok: true, count: 1, fixtures: [{ id: 990001, home: { name: "CI Home" }, away: { name: "CI Away" } }],
  }, loopback, "3213"));
  assert.throws(() => assertSyntheticFixtureResponse(true, {
    ok: true, count: 1, fixtures: [{ id: 990001, home: { name: "Synthetic Home" }, away: { name: "Synthetic Away" } }],
  }, loopback, "3213"), /Unexpected synthetic fixture/);

  const protectedMode = resolveLoadMockExpectations({ MARIADB_LOAD_MOCK_MODE: "protected-google-ci" });
  assert.equal(protectedMode.mode, "protected-google-ci");
  assert.equal(protectedMode.expectedHomeName, "Synthetic Home");
  assert.equal(protectedMode.expectedAwayName, "Synthetic Away");
  assert.doesNotThrow(() => assertSyntheticFixtureResponse(true, {
    ok: true, count: 1, fixtures: [{ id: 990001, home: { name: "Synthetic Home" }, away: { name: "Synthetic Away" } }],
  }, protectedMode, "3213"));
  assert.throws(() => assertSyntheticFixtureResponse(true, {
    ok: true, count: 1, fixtures: [{ id: 990001, home: { name: "CI Home" }, away: { name: "CI Away" } }],
  }, protectedMode, "3213"), /Unexpected synthetic fixture/);

  assert.throws(() => resolveLoadMockExpectations({ MARIADB_LOAD_MOCK_MODE: "arbitrary-mode" }), /Unsupported MARIADB_LOAD_MOCK_MODE/);
});

test("reconcileProviderStatus uses authenticated Google headers, requires synthetic marker, and returns available=true", async () => {
  const exp = Math.floor(Date.now() / 1000) + 300;
  const fakeJwt = `${Buffer.from("{}").toString("base64url")}.${Buffer.from(JSON.stringify({ exp })).toString("base64url")}.sig`;
  const manager = createGoogleIdTokenManager(async (audience) => {
    assert.equal(audience, "https://synthetic.example.test");
    return fakeJwt;
  });
  let capturedHeaders;
  let capturedRedirect;
  const result = await reconcileProviderStatus({
    env: googleSyntheticEnvironment,
    tokenManager: manager,
    fetchImpl: async (url, init) => {
      assert.equal(String(url), "https://synthetic.example.test/status");
      capturedHeaders = init?.headers;
      capturedRedirect = init?.redirect;
      return new Response(JSON.stringify({
        get: "status",
        parameters: [],
        errors: [],
        results: 1,
        response: {
          subscription: { plan: "Synthetic-Development", active: true, end: "2099-01-01T00:00:00Z" },
          requests: { current: 2, limit_day: 100 },
        },
      }), { status: 200, headers: { "content-type": "application/json", "x-football-synthetic": "true" } });
    },
  });
  assert.equal(result.available, true);
  assert.equal(result.plan, "Synthetic-Development");
  assert.equal(result.active, true);
  assert.equal(result.requestsCurrent, 2);
  assert.equal(capturedRedirect, "manual");
  assert.equal(capturedHeaders["x-apisports-key"], googleSyntheticEnvironment.API_FOOTBALL_KEY);
  assert.equal(capturedHeaders.Authorization, `Bearer ${fakeJwt}`);
  assert.equal(capturedHeaders["X-Serverless-Authorization"], `Bearer ${fakeJwt}`);

  // Missing synthetic response marker must fail closed
  await assert.rejects(() => reconcileProviderStatus({
    env: googleSyntheticEnvironment,
    tokenManager: manager,
    fetchImpl: async () => new Response("{}", { status: 200 }),
  }), /marker/);
});

test("protected synthetic-provider tracks inFlightRequests during delayed upstream calls", async () => {
  const serviceEnv = {
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
    SYNTHETIC_PROVIDER_API_KEY: "gcp-development-synthetic-delay-test",
    SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: "https://synthetic.example.test",
    SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA: "app@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_ALLOWED_TEST_SA: "tester@football-scores-dev.iam.gserviceaccount.com",
    SYNTHETIC_PROVIDER_DELAY_MS: "150",
    HOSTNAME: "127.0.0.1",
    PORT: "0",
  };
  const { server } = createSyntheticProviderServer({
    env: serviceEnv,
    verifyIdToken: async (token) => {
      if (token === "app-token") return { aud: serviceEnv.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE, email: serviceEnv.SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA, email_verified: true };
      if (token === "test-token") return { aud: serviceEnv.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE, email: serviceEnv.SYNTHETIC_PROVIDER_ALLOWED_TEST_SA, email_verified: true };
      throw new Error("invalid");
    },
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const pending = fetch(`${baseUrl}/fixtures?date=2026-11-26`, {
      headers: { authorization: "Bearer app-token", "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY },
    });
    let observedInFlight = false;
    for (let i = 0; i < 30; i += 1) {
      const stats = await (await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } })).json();
      if (stats.inFlightRequests >= 1) { observedInFlight = true; break; }
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(observedInFlight, true);
    const done = await pending;
    assert.equal(done.status, 200);
    const after = await (await fetch(`${baseUrl}/__stats`, { headers: { authorization: "Bearer test-token" } })).json();
    assert.equal(after.inFlightRequests, 0);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("structured logging strips forbidden keys and redacts embedded URLs, bearer tokens, and synthetic keys", () => {
  const sanitized = sanitizeLogFields({
    signal: "SIGTERM",
    password: "do-not-log-password",
    secretValue: "do-not-log-secret",
    api_key: "do-not-log-key",
    authorization: "Bearer secret-token",
    detail: "Failed connecting to mysql://user:pass@10.0.0.5:3306/db with Bearer eyJhbGciOiJIUzI1NiJ9 and gcp-development-synthetic-abc123",
    count: 5,
    ok: true,
    empty: null,
  });
  assert.equal("password" in sanitized, false);
  assert.equal("secretValue" in sanitized, false);
  assert.equal("api_key" in sanitized, false);
  assert.equal("authorization" in sanitized, false);
  assert.equal("empty" in sanitized, false);
  assert.equal(sanitized.signal, "SIGTERM");
  assert.equal(sanitized.count, 5);
  assert.equal(sanitized.ok, true);
  assert.doesNotMatch(String(sanitized.detail), /mysql:\/\/|pass@|eyJhbGci|gcp-development-synthetic-/);
  const formatted = JSON.parse(formatStructuredLog("warn", "test_event", { signal: "SIGTERM", secret: "hidden" }));
  assert.equal(formatted.severity, "WARN");
  assert.equal(formatted.event, "test_event");
  assert.equal("secret" in formatted, false);
});

test("graceful shutdown handler closes pool cleanly, fails nonzero on error/timeout, and deduplicates signals", async () => {
  const events = [];
  const exits = [];
  let closeCalls = 0;
  let started = false;
  const shutdownOk = createNodeShutdownHandler({
    onStart: () => { started = true; },
    closePool: async () => { closeCalls += 1; },
    exit: (code) => exits.push(code),
    log: (level, event) => events.push(`${level}:${event}`),
    timeoutMs: 1_000,
  });
  await Promise.all([shutdownOk("SIGTERM"), shutdownOk("SIGINT")]);
  assert.equal(started, true);
  assert.equal(closeCalls, 1);
  assert.deepEqual(exits, [0]);
  assert.deepEqual(events, ["info:application_shutdown_started", "info:application_shutdown_complete"]);

  const failExits = [];
  const shutdownFail = createNodeShutdownHandler({
    closePool: async () => { throw new Error("pool close failed"); },
    exit: (code) => failExits.push(code),
    log: () => undefined,
    timeoutMs: 1_000,
  });
  await shutdownFail("SIGTERM");
  assert.deepEqual(failExits, [1]);

  const timeoutExits = [];
  const shutdownTimeout = createNodeShutdownHandler({
    closePool: () => new Promise(() => undefined),
    exit: (code) => timeoutExits.push(code),
    log: () => undefined,
    timeoutMs: 25,
  });
  void shutdownTimeout("SIGTERM");
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(timeoutExits, [1]);
});

test("unit-test environment sanitizer also strips Google Cloud, Cloud SQL, Cloud Run, and synthetic-provider variables", () => {
  const clean = sanitizedUnitTestEnvironment({
    PATH: "kept",
    GOOGLE_CLOUD_PROJECT: "football-scores-dev",
    GOOGLE_CLOUD_SYNTHETIC_AUTHORISED: "true",
    CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED: "true",
    CLOUD_RUN_JOB: "football-migration-dev",
    K_SERVICE: "football-app-dev",
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
  });
  assert.deepEqual(clean, { PATH: "kept" });
});

test("container, templates, and manual workflow retain non-root, standalone, placeholder, and non-deploying safeguards", async () => {
  const [dockerfile, dockerignore, nextConfig, workflowText, appYaml, jobYaml, synthYaml, infraYaml] = await Promise.all([
    readFile("Dockerfile", "utf8"),
    readFile(".dockerignore", "utf8"),
    readFile("next.config.ts", "utf8"),
    readFile(".github/workflows/container-integration.yml", "utf8"),
    readFile("deploy/google-cloud/application.template.yaml", "utf8"),
    readFile("deploy/google-cloud/migration-job.template.yaml", "utf8"),
    readFile("deploy/google-cloud/synthetic-provider.template.yaml", "utf8"),
    readFile("deploy/google-cloud/infrastructure-placeholders.template.yaml", "utf8"),
  ]);

  assert.match(nextConfig, /output:\s*"standalone"/);
  assert.match(dockerfile, /RUN mkdir -p \/app\/public && npm run build/);
  assert.match(dockerfile, /USER 1001:1001/);
  assert.match(dockerfile, /CMD \["node", "server\.js"\]/);
  assert.match(dockerfile, /FROM node:22\.17\.1-bookworm-slim AS migration/);
  assert.match(dockerfile, /FROM node:22\.17\.1-bookworm-slim AS synthetic-provider/);
  assert.match(dockerfile, /scripts\/lib\/google-id-token-verifier\.mjs/);
  assert.match(dockerignore, /^\.env\.\*$/m);
  assert.match(dockerignore, /^\*\.pem$/m);
  assert.match(dockerignore, /^docs\/phase-m3-checkpoint-review\.md$/m);
  assert.match(dockerignore, /^docs\/phase-m6-hosted-staging-validation\.md$/m);

  // Parse all YAML artifacts with js-yaml to verify syntax and structure
  const workflow = yaml.load(workflowText);
  assert.ok(workflow.on && "workflow_dispatch" in workflow.on);
  assert.deepEqual(workflow.on.push.branches, ["feat/phase1b-persistent-football-cache"]);
  assert.equal(workflow.permissions.contents, "read");
  assert.doesNotMatch(workflowText, /gcloud\s+(run|sql|services)|google-github-actions\/deploy/);
  assert.match(workflowText, /test:mariadb:load/);
  assert.match(workflowText, /test:mariadb:persistence/);
  assert.match(workflowText, /test:mariadb:outage/);
  assert.match(workflowText, /football-migration:test/);
  assert.match(workflowText, /football-synthetic:test/);
  assert.match(workflowText, /protected-google-ci/);
  assert.match(workflowText, /football-synthetic-auth-ci:test/);
  assert.match(workflowText, /docker network create --internal/);
  assert.match(workflowText, /--network-alias metadata\.google\.internal/);
  assert.match(workflowText, /ip_unprivileged_port_start=80/);
  assert.match(workflowText, /providerStatus\.available == true/);
  assert.match(workflowText, /Synthetic-Development/);
  assert.match(workflowText, /inFlightRequests/);
  assert.match(workflowText, /checksum-mismatch/);
  assert.match(workflowText, /lock-contention/);
  assert.match(workflowText, /partial-ddl/);
  assert.match(workflowText, /inflight-response\.json/);

  const appDoc = yaml.load(appYaml);
  assert.equal(appDoc.spec.template.metadata.annotations["autoscaling.knative.dev/minScale"], "0");
  assert.equal(appDoc.spec.template.metadata.annotations["autoscaling.knative.dev/maxScale"], "3");
  assert.equal(appDoc.spec.template.spec.containerConcurrency, 20);
  assert.equal(appDoc.spec.template.spec.containers[0].resources.limits.cpu, "1");
  assert.equal(appDoc.spec.template.spec.containers[0].resources.limits.memory, "512Mi");
  const poolLimit = appDoc.spec.template.spec.containers[0].env.find((entry) => entry.name === "MYSQL_CONNECTION_LIMIT");
  assert.equal(poolLimit?.value, "5");

  const jobDoc = yaml.load(jobYaml);
  assert.equal(jobDoc.spec.template.spec.taskCount, 1);
  assert.equal(jobDoc.spec.template.spec.parallelism, 1);
  assert.equal(jobDoc.spec.template.spec.template.spec.maxRetries, 0);
  assert.equal(jobDoc.spec.template.spec.template.spec.timeoutSeconds, "900");

  const synthDoc = yaml.load(synthYaml);
  assert.equal(synthDoc.metadata.annotations["run.googleapis.com/ingress"], "internal");
  assert.equal(synthDoc.spec.template.metadata.annotations["autoscaling.knative.dev/maxScale"], "1");

  const infraDoc = yaml.load(infraYaml);
  assert.equal(infraDoc.metadata.region, "europe-west1");
  assert.equal(infraDoc.cloudSql.edition, "ENTERPRISE");
  assert.equal(infraDoc.cloudSql.databaseVersion, "MYSQL_8_4");
  assert.equal(infraDoc.cloudSql.availabilityType, "ZONAL");
  assert.equal(infraDoc.cloudSql.tier, "db-f1-micro");
  assert.equal(infraDoc.cloudSql.storageSizeGb, 10);
  assert.equal(infraDoc.cloudSql.connectionBudgetPlanning.plannedEnvelopeTotal, 43);
  assert.equal(infraDoc.cloudSql.connectionBudgetPlanning.isGuaranteedMaximum, false);
});

function parseImageInspectLoop(buildRun) {
  const loopMatch = buildRun.match(/for image in \\?\r?\n([\s\S]*?)\r?\ndo\r?\n([\s\S]*?)\r?\ndone\s*\|\s*tee\s+artifacts\/container-integration\/images\.txt/);
  assert.ok(loopMatch, "Build step must iterate images into artifacts/container-integration/images.txt");
  const images = loopMatch[1]
    .replace(/\\/g, "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const body = loopMatch[2];
  return { images, body };
}

function executeImageReportingDouble({ images, body, inspectDouble }) {
  assert.match(body, /docker image inspect[\s\S]*--format 'id=\{\{\.Id\}\} size_bytes=\{\{\.Size\}\}'[\s\S]*"\$image"\s*\|\|\s*exit 1/);
  const lines = [];
  for (const image of images) {
    const out = inspectDouble([image]);
    lines.push(`${image} ${out}`);
  }
  return lines;
}

function executeFailFastInnerAssertions(innerScript, workDir, uid = "1001") {
  const statements = innerScript.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  assert.ok(statements.length >= 8, "Expected multiple inner security assertions");
  for (const statement of statements) {
    if (statement === 'test "$(id -u)" = "1001"') {
      if (uid !== "1001") throw new Error(`Assertion failed: ${statement}`);
      continue;
    }
    const negated = statement.match(/^test ! -(e|d|f) (\S+)$/);
    if (negated) {
      const target = join(workDir, negated[2]);
      if (existsSync(target)) throw new Error(`Assertion failed: ${statement}`);
      continue;
    }
    const positive = statement.match(/^test -(f|d|e) (\S+)$/);
    if (positive) {
      const target = join(workDir, positive[2]);
      if (!existsSync(target)) throw new Error(`Assertion failed: ${statement}`);
      continue;
    }
    throw new Error(`Unsupported assertion in security block: ${statement}`);
  }
}

function parseSingleProtectedLoadReport(raw) {
  let report;
  try {
    report = JSON.parse(raw);
  } catch {
    throw new Error("Load artifact must contain exactly one valid JSON document");
  }
  if (!report || typeof report !== "object" || Array.isArray(report)) throw new Error("Load artifact must contain one JSON object");
  if (!report.cold || !report.warm || !Array.isArray(report.cold.failures) || !Array.isArray(report.warm.failures)) throw new Error("Cold and warm results are required");
  if (report.cold.failures.length !== 0 || report.warm.failures.length !== 0) throw new Error("Load failures must be zero");
  if (typeof report.provider?.stats?.bootIdentity !== "string" || report.provider.stats.bootIdentity.length === 0) throw new Error("Provider boot identity is required");
  if (typeof report.provider.stats.counterGeneration !== "string" || report.provider.stats.counterGeneration.length === 0) throw new Error("Provider counter generation is required");
  if (report.provider.coldRequests !== 1 || report.provider.warmAdditionalRequests !== 0 || report.provider.stats.fixtureRequests !== 1) throw new Error("Provider request counts violate acceptance requirements");
  return report;
}

test("container load artifacts are pure single JSON objects and report producer failures propagate", async () => {
  const workflowText = await readFile(".github/workflows/container-integration.yml", "utf8");
  const workflow = yaml.load(workflowText);
  const integrationStep = workflow.jobs.validate.steps.find((step) => step.name === "Run isolated Unix-socket migrations, protected auth lane, in-flight SIGTERM, and loopback regression");
  assert.ok(integrationStep?.run);
  assert.match(integrationStep.run, /set -euo pipefail/);

  for (const command of ["test:mariadb:load", "test:mariadb:persistence", "test:mariadb:outage"]) {
    assert.doesNotMatch(integrationStep.run, new RegExp(`npm run ${command}\\s*\\|\\s*tee`));
    assert.match(integrationStep.run, new RegExp(`npm run --silent ${command}\\s*\\|\\s*tee`));
  }
  assert.match(integrationStep.run, /jq -e -s '[\s\S]*length == 1/);
  assert.match(integrationStep.run, /bootIdentity[\s\S]*type == "string" and length > 0/);
  assert.match(integrationStep.run, /counterGeneration[\s\S]*type == "string" and length > 0/);

  const valid = {
    cold: { requests: 200, failures: [] },
    warm: { requests: 40, failures: [] },
    provider: {
      coldRequests: 1,
      warmAdditionalRequests: 0,
      stats: { bootIdentity: "boot-1", counterGeneration: "generation-1", fixtureRequests: 1 },
    },
  };
  assert.deepEqual(parseSingleProtectedLoadReport(JSON.stringify(valid)), valid);
  assert.throws(() => parseSingleProtectedLoadReport(`> app@0.3.0 test:mariadb:load\n${JSON.stringify(valid)}`), /exactly one valid JSON/);
  assert.throws(() => parseSingleProtectedLoadReport(`${JSON.stringify(valid)}\n${JSON.stringify(valid)}`), /exactly one valid JSON/);
  assert.throws(() => parseSingleProtectedLoadReport("{ malformed"), /exactly one valid JSON/);
  assert.throws(() => parseSingleProtectedLoadReport(JSON.stringify({ ...valid, provider: { ...valid.provider, stats: { ...valid.provider.stats, bootIdentity: "" } } })), /boot identity/);
  assert.throws(() => parseSingleProtectedLoadReport(JSON.stringify({ ...valid, provider: { ...valid.provider, stats: { ...valid.provider.stats, counterGeneration: null } } })), /counter generation/);
  assert.throws(() => parseSingleProtectedLoadReport(JSON.stringify({ ...valid, cold: { ...valid.cold, failures: ["failed"] } })), /failures must be zero/);

  if (process.platform !== "win32") {
    const workDir = await mkdtemp(join(tmpdir(), "json-pipefail-test-"));
    try {
      assert.throws(() => execFileSync("bash", ["-c", "set -euo pipefail; node -e 'process.stdout.write(JSON.stringify({ok:false})); process.exit(7)' | tee report.json"], { cwd: workDir, stdio: "pipe" }));
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
});

test("container workflow image reporting inspects exactly four images one at a time and propagates inspection failure", async () => {
  const workflowText = await readFile(".github/workflows/container-integration.yml", "utf8");
  const workflow = yaml.load(workflowText);
  assert.deepEqual(workflow.on.push.branches, ["feat/phase1b-persistent-football-cache"]);
  assert.doesNotMatch(workflowText, /docker images\s+--format/);

  const buildStep = workflow.jobs.validate.steps.find((step) => step.name === "Build application, migration, synthetic-provider, and CI-only images");
  assert.ok(buildStep?.run);
  assert.match(buildStep.run, /set -euo pipefail/);
  assert.match(buildStep.run, /test "\$\(wc -l < artifacts\/container-integration\/images\.txt\)" -eq 4/);

  const { images, body } = parseImageInspectLoop(buildStep.run);
  assert.deepEqual(images, [
    "football-app:test",
    "football-migration:test",
    "football-synthetic:test",
    "football-synthetic-auth-ci:test",
  ]);

  const fixtureResults = {
    "football-app:test": "id=sha256:1111111111111111111111111111111111111111111111111111111111111111 size_bytes=210000000",
    "football-migration:test": "id=sha256:2222222222222222222222222222222222222222222222222222222222222222 size_bytes=180000000",
    "football-synthetic:test": "id=sha256:3333333333333333333333333333333333333333333333333333333333333333 size_bytes=190000000",
    "football-synthetic-auth-ci:test": "id=sha256:4444444444444444444444444444444444444444444444444444444444444444 size_bytes=190500000",
  };
  const calls = [];
  const lines = executeImageReportingDouble({
    images,
    body,
    inspectDouble: (args) => {
      assert.equal(args.length, 1, "Each docker image inspect call must take exactly one image reference");
      calls.push(args[0]);
      return fixtureResults[args[0]];
    },
  });
  assert.equal(calls.length, 4);
  assert.equal(lines.length, 4);
  for (const line of lines) {
    assert.match(line, /^football-[a-z-]+:test id=sha256:[0-9a-f]{64} size_bytes=[0-9]+$/);
  }

  assert.throws(() => executeImageReportingDouble({
    images,
    body,
    inspectDouble: (args) => {
      if (args[0] === "football-migration:test") throw new Error("inspect failed");
      return fixtureResults[args[0]];
    },
  }), /inspect failed/);

  // On POSIX hosts (including GitHub Actions ubuntu-latest), also execute the literal workflow shell snippet via bash
  if (process.platform !== "win32") {
    const reportingStart = buildStep.run.indexOf("for image in \\");
    const reportingScript = buildStep.run.slice(reportingStart);
    const workDir = await mkdtemp(join(tmpdir(), "img-report-test-"));
    try {
      await mkdir(join(workDir, "artifacts", "container-integration"), { recursive: true });
      const dockerDouble = `
set -euo pipefail
CALL_LOG="${workDir}/inspect-calls.log"
docker() {
  if [ "$1" = "image" ] && [ "$2" = "inspect" ]; then
    shift 2
    if [ "$1" = "--format" ]; then shift 2; fi
    if [ "$#" -ne 1 ]; then echo "expected exactly one image reference" >&2; return 2; fi
    echo "$1" >> "$CALL_LOG"
    if [ "\${FAIL_ON_IMAGE:-}" = "$1" ]; then return 1; fi
    case "$1" in
      football-app:test) echo "${fixtureResults["football-app:test"]}" ;;
      football-migration:test) echo "${fixtureResults["football-migration:test"]}" ;;
      football-synthetic:test) echo "${fixtureResults["football-synthetic:test"]}" ;;
      football-synthetic-auth-ci:test) echo "${fixtureResults["football-synthetic-auth-ci:test"]}" ;;
      *) return 1 ;;
    esac
    return 0
  fi
  return 1
}
${reportingScript}
`;
      execFileSync("bash", ["-c", dockerDouble], { cwd: workDir, stdio: "pipe" });
      const bashCalls = (await readFile(join(workDir, "inspect-calls.log"), "utf8")).trim().split(/\r?\n/);
      assert.deepEqual(bashCalls, images);
      assert.throws(() => execFileSync("bash", ["-c", dockerDouble], {
        cwd: workDir,
        env: { ...process.env, FAIL_ON_IMAGE: "football-migration:test" },
        stdio: "pipe",
      }));
    } finally {
      await rm(workDir, { recursive: true, force: true });
    }
  }
});

test("container workflow image security blocks use sh -ec and propagate inner assertion failures", async () => {
  const workflowText = await readFile(".github/workflows/container-integration.yml", "utf8");
  const workflow = yaml.load(workflowText);
  const inspectStep = workflow.jobs.validate.steps.find((step) => step.name === "Inspect image security, metadata, and excluded files");
  assert.ok(inspectStep?.run);
  assert.match(inspectStep.run, /set -euo pipefail/);

  for (const image of ["football-app:test", "football-migration:test", "football-synthetic:test"]) {
    assert.match(inspectStep.run, new RegExp(`docker run --rm --entrypoint sh ${image} -ec '`));
  }
  assert.doesNotMatch(inspectStep.run, /docker run --rm --entrypoint sh \S+ -c '/);

  const appBlockMatch = inspectStep.run.match(/docker run --rm --entrypoint sh football-app:test -ec '([\s\S]*?)'/);
  assert.ok(appBlockMatch?.[1]);
  const innerScript = appBlockMatch[1];

  const workDir = await mkdtemp(join(tmpdir(), "img-sec-test-"));
  try {
    await writeFile(join(workDir, "server.js"), "// standalone");
    await mkdir(join(workDir, ".next", "static"), { recursive: true });
    await mkdir(join(workDir, "public"), { recursive: true });

    // Clean layout passes all inner assertions
    assert.doesNotThrow(() => executeFailFastInnerAssertions(innerScript, workDir, "1001"));
    assert.throws(() => executeFailFastInnerAssertions(innerScript, workDir, "0"), /id -u/);

    // Early assertion failure (.env present) fails immediately even though final assertion (no tsx) passes
    await writeFile(join(workDir, ".env"), "FORBIDDEN=true");
    assert.throws(() => executeFailFastInnerAssertions(innerScript, workDir, "1001"), /\.env/);

    if (process.platform !== "win32") {
      await rm(join(workDir, ".env"));
      const runInnerBash = () => execFileSync("bash", ["-ec", `id() { echo 1001; }\n${innerScript}`], { cwd: workDir, stdio: "pipe" });
      assert.doesNotThrow(runInnerBash);
      await writeFile(join(workDir, ".env"), "FORBIDDEN=true");
      assert.throws(runInnerBash);
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("CI controlled verifier delegates to production createGoogleIdTokenVerifier and enforces strict expiry and role separation", async () => {
  const harnessSource = await readFile("scripts/ci-protected-provider-harness.mjs", "utf8");
  assert.match(harnessSource, /import \{ createGoogleIdTokenVerifier \} from "\.\/lib\/google-id-token-verifier\.mjs";/);
  assert.match(harnessSource, /return createGoogleIdTokenVerifier\(controlledClient, nowSeconds\);/);

  const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const publicCertificate = publicKey.export({ type: "spki", format: "pem" });
  const audience = "https://127.0.0.1:4443";
  const appEmail = "app@football-scores-dev.iam.gserviceaccount.com";
  const adminEmail = "tester@football-scores-dev.iam.gserviceaccount.com";
  const issuedNow = Math.floor(Date.now() / 1000);
  const issue = createCiTokenIssuer(privateKey);
  const verifyIdToken = createControlledCiGoogleVerifier(publicCertificate, () => issuedNow);

  const fixtures = buildCiTokenFixtures({ issue, appEmail, audience, issuedNow });
  const adminToken = issue(adminEmail, audience, {}, issuedNow);
  const exactBoundaryToken = issue(appEmail, audience, { iat: issuedNow - 600, exp: issuedNow }, issuedNow);

  // Verify tamperSignature genuinely mutates decoded signature bytes
  const originalSig = Buffer.from(fixtures["app.token"].split(".")[2], "base64url");
  const tamperedSig = Buffer.from(tamperSignature(fixtures["app.token"]).split(".")[2], "base64url");
  assert.notEqual(originalSig.compare(tamperedSig), 0);

  // Valid token accepted
  const validClaims = await verifyIdToken(fixtures["app.token"], audience);
  assert.equal(validClaims.email, appEmail);
  assert.equal(validClaims.email_verified, true);

  // Strict expiry rejection: within 300s Google library tolerance (-10s), exact boundary (exp === now), and long expired (-600s)
  await assert.rejects(() => verifyIdToken(fixtures["expired-recent.token"], audience), /claims are invalid/);
  await assert.rejects(() => verifyIdToken(exactBoundaryToken, audience), /claims are invalid/);
  await assert.rejects(() => verifyIdToken(fixtures["expired-long.token"], audience));

  // Signature, audience, issuer, and verified-email rejection
  await assert.rejects(() => verifyIdToken(fixtures["invalid-signature.token"], audience));
  await assert.rejects(() => verifyIdToken(fixtures["wrong-audience.token"], audience));
  await assert.rejects(() => verifyIdToken(fixtures["wrong-issuer.token"], audience));
  await assert.rejects(() => verifyIdToken(fixtures["unverified-email.token"], audience), /identity is invalid/);

  // End-to-end HTTP check against createSyntheticProviderServer using the real controlled CI verifier
  const serviceEnv = {
    SYNTHETIC_PROVIDER_SERVICE_AUTHORISED: "true",
    SYNTHETIC_PROVIDER_API_KEY: "gcp-development-synthetic-verifier-test",
    SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE: audience,
    SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA: appEmail,
    SYNTHETIC_PROVIDER_ALLOWED_TEST_SA: adminEmail,
    SYNTHETIC_PROVIDER_DELAY_MS: "0",
    HOSTNAME: "127.0.0.1",
    PORT: "0",
  };
  const { server } = createSyntheticProviderServer({ env: serviceEnv, verifyIdToken });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    const baseUrl = `http://127.0.0.1:${address.port}`;

    assert.equal((await fetch(`${baseUrl}/fixtures`)).status, 401);
    for (const name of [
      "invalid-signature.token",
      "wrong-audience.token",
      "wrong-issuer.token",
      "expired-recent.token",
      "expired-long.token",
      "unauthorized.token",
      "unverified-email.token",
    ]) {
      const resp = await fetch(`${baseUrl}/fixtures`, {
        headers: { authorization: `Bearer ${fixtures[name]}`, "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY },
      });
      assert.equal(resp.status, 403, `Expected 403 for ${name}, observed ${resp.status}`);
    }
    assert.equal((await fetch(`${baseUrl}/fixtures`, {
      headers: { authorization: `Bearer ${fixtures["app.token"]}`, "x-apisports-key": "wrong" },
    })).status, 401);
    assert.equal((await fetch(`${baseUrl}/__stats`, {
      headers: { authorization: `Bearer ${fixtures["app.token"]}` },
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/__reset`, {
      method: "POST",
      headers: { authorization: `Bearer ${fixtures["app.token"]}` },
    })).status, 403);
    assert.equal((await fetch(`${baseUrl}/__ready`, {
      headers: { authorization: `Bearer ${adminToken}` },
    })).status, 200);

    // Rejected requests must not increment fixture counters
    const beforeValid = await (await fetch(`${baseUrl}/__stats`, {
      headers: { authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(beforeValid.fixtureRequests, 0);

    // Valid runtime token + synthetic key succeeds
    const okResp = await fetch(`${baseUrl}/fixtures?date=2026-11-25`, {
      headers: { authorization: `Bearer ${fixtures["app.token"]}`, "x-apisports-key": serviceEnv.SYNTHETIC_PROVIDER_API_KEY },
    });
    assert.equal(okResp.status, 200);
    assert.equal(okResp.headers.get("x-football-synthetic"), "true");
    const afterValid = await (await fetch(`${baseUrl}/__stats`, {
      headers: { authorization: `Bearer ${adminToken}` },
    })).json();
    assert.equal(afterValid.fixtureRequests, 1);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
