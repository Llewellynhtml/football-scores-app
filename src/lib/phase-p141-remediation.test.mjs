import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cacheKey } from "./football-cache.ts";
import {
  assertDatabaseStateRestored,
  assertIsolatedScopeCleanBeforeTest,
  assertNoOwnedKeyCollisions,
  assertPrimaryDatabaseUnchanged,
  assertSafeCatalogueCleanupEnvironment,
  buildCanonicalCacheNamespace,
  canonicalCacheKey,
  captureDatabaseStateSnapshot,
  CatalogueInjectedVerificationError,
  CatalogueIsolationViolationError,
  CatalogueOwnershipCollisionError,
  CatalogueQuiescenceTimeoutError,
  cleanupIsolatedCatalogueArtifacts,
  deriveOwnedCatalogueCacheKeys,
  verifyLiveDatabaseIdentity,
  waitForIsolatedAttemptsSettled,
} from "../../scripts/lib/catalogue-persistence-cleanup.mjs";
import {
  APPROVED_TEST_PROFILES,
  buildProfileEnvironment,
  resolveApprovedProfile,
  resolveTsxCliPath,
} from "../../scripts/lib/test-profiles.mjs";

function createTransactionalSqlDouble({
  engine = "mariadb",
  database = "football_scores_test_catalogue_ci",
  failOnSqlSubstring = null,
} = {}) {
  const tables = {
    football_provider_cache: new Map(),
    football_cache_leases: new Map(),
    football_api_attempts: new Map(),
    football_api_usage_daily: new Map(),
    football_quota_locks: new Map(),
    schema_migrations: new Map([
      ["001_schema_migrations.sql", { version: "001_schema_migrations.sql", checksum_sha256: "hash1" }],
      ["002_cache_and_quota.sql", { version: "002_cache_and_quota.sql", checksum_sha256: "hash2" }],
    ]),
  };
  let txBackup = null;
  const sqlLog = [];

  const cloneTables = () => Object.fromEntries(
    Object.entries(tables).map(([name, map]) => [
      name,
      new Map([...map.entries()].map(([pk, row]) => [pk, { ...row }])),
    ]),
  );

  return {
    tables,
    sqlLog,
    async beginTransaction() {
      sqlLog.push("BEGIN");
      txBackup = cloneTables();
    },
    async commit() {
      sqlLog.push("COMMIT");
      txBackup = null;
    },
    async rollback() {
      sqlLog.push("ROLLBACK");
      if (txBackup) {
        for (const [name, map] of Object.entries(txBackup)) tables[name] = map;
      }
      txBackup = null;
    },
    async execute(sql, params = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      sqlLog.push(normalized);

      if (failOnSqlSubstring && normalized.includes(failOnSqlSubstring)) {
        throw new Error(`Simulated DB failure on: ${failOnSqlSubstring}`);
      }

      if (normalized.startsWith("SELECT DATABASE() AS dbName")) {
        return [[{
          dbName: database,
          serverVersion: engine === "mariadb" ? "11.8.9-MariaDB-ubu2404" : "8.4.7",
          currentUser: "football_runtime@127.0.0.1",
        }]];
      }
      if (normalized.startsWith("SELECT state, COUNT(*) AS amount FROM football_api_attempts")) {
        const [scope] = params;
        const counts = new Map();
        for (const row of tables.football_api_attempts.values()) {
          if (row.quota_scope === scope && (row.state === "RESERVED" || row.state === "DISPATCHED")) {
            counts.set(row.state, (counts.get(row.state) ?? 0) + 1);
          }
        }
        return [[...counts.entries()].map(([state, amount]) => ({ state, amount }))];
      }
      if (normalized.startsWith("SELECT cache_key, payload, expires_at")) {
        return [[...tables.football_provider_cache.values()]
          .sort((a, b) => a.cache_key.localeCompare(b.cache_key))
          .map((row) => ({ ...row, payload_valid: 1 }))];
      }
      if (normalized.startsWith("SELECT cache_key, LOWER(HEX(owner_token))")) {
        return [[...tables.football_cache_leases.values()]
          .sort((a, b) => a.cache_key.localeCompare(b.cache_key))];
      }
      if (normalized.startsWith("SELECT LOWER(HEX(attempt_id))")) {
        return [[...tables.football_api_attempts.values()]
          .sort((a, b) => a.attempt_hex.localeCompare(b.attempt_hex))];
      }
      if (normalized.startsWith("SELECT quota_scope, day, outbound_calls")) {
        return [[...tables.football_api_usage_daily.values()]
          .sort((a, b) => `${a.quota_scope}:${a.day}`.localeCompare(`${b.quota_scope}:${b.day}`))];
      }
      if (normalized.startsWith("SELECT quota_scope, touched_at FROM football_quota_locks")) {
        return [[...tables.football_quota_locks.values()]
          .sort((a, b) => a.quota_scope.localeCompare(b.quota_scope))];
      }
      if (normalized.startsWith("SELECT version, checksum_sha256 FROM schema_migrations")) {
        return [[...tables.schema_migrations.values()]
          .sort((a, b) => a.version.localeCompare(b.version))];
      }
      if (normalized === "DELETE FROM football_cache_leases WHERE cache_key = ?") {
        return [{ affectedRows: tables.football_cache_leases.delete(params[0]) ? 1 : 0 }];
      }
      if (normalized === "DELETE FROM football_provider_cache WHERE cache_key = ?") {
        return [{ affectedRows: tables.football_provider_cache.delete(params[0]) ? 1 : 0 }];
      }
      if (normalized === "DELETE FROM football_api_attempts WHERE quota_scope = ?") {
        let affected = 0;
        for (const [pk, row] of [...tables.football_api_attempts.entries()]) {
          if (row.quota_scope === params[0]) {
            tables.football_api_attempts.delete(pk);
            affected += 1;
          }
        }
        return [{ affectedRows: affected }];
      }
      if (normalized === "DELETE FROM football_api_usage_daily WHERE quota_scope = ?") {
        let affected = 0;
        for (const [pk, row] of [...tables.football_api_usage_daily.entries()]) {
          if (row.quota_scope === params[0]) {
            tables.football_api_usage_daily.delete(pk);
            affected += 1;
          }
        }
        return [{ affectedRows: affected }];
      }
      if (normalized === "DELETE FROM football_quota_locks WHERE quota_scope = ?") {
        return [{ affectedRows: tables.football_quota_locks.delete(params[0]) ? 1 : 0 }];
      }
      throw new Error(`Unexpected SQL in P1.4.1 double: ${normalized}`);
    },
  };
}

const VALID_CATALOGUE_ENV = {
  CI: "true",
  MARIADB_ISOLATED_DATABASE: "true",
  DATABASE_PROVIDER: "mysql",
  SQL_DATABASE_ENGINE: "mariadb",
  MYSQL_HOST: "127.0.0.1",
  MYSQL_PORT: "3306",
  MYSQL_DATABASE: "football_scores_test_catalogue_ci",
  PRIMARY_INTEGRATION_DATABASE: "football_scores_test_ci",
  MYSQL_USER: "football_runtime",
  MYSQL_PASSWORD: "ci-runtime-only",
  API_FOOTBALL_PROVIDER_MODE: "synthetic-loopback",
  API_FOOTBALL_BASE_URL: "http://127.0.0.1:4310",
  API_FOOTBALL_KEY: "integration-test-key",
  FOOTBALL_FIXED_DATE_UTC: "2026-11-25",
  FOOTBALL_QUOTA_SCOPE: "catalogue-persistence-ci-mariadb-999",
};

test("P1.4.1-A1 canonical owned cache keys match production cacheKey() bit-for-bit and reject pre-existing fresh, expired, and lease collisions", async () => {
  const namespace = buildCanonicalCacheNamespace(VALID_CATALOGUE_ENV);
  const ownedVerify = deriveOwnedCatalogueCacheKeys(VALID_CATALOGUE_ENV, "verify");
  const ownedInject = deriveOwnedCatalogueCacheKeys(VALID_CATALOGUE_ENV, "inject-failure");
  assert.equal(ownedVerify.length, 8);
  assert.equal(ownedInject.length, 4);

  // Bit-for-bit parity with production src/lib/football-cache.ts cacheKey()
  for (const entry of ownedVerify) {
    assert.equal(entry.cacheKey, cacheKey(entry.pathname, entry.params, namespace));
    assert.equal(entry.cacheKey, canonicalCacheKey(entry.pathname, entry.params, namespace));
  }

  // Fresh cache-key collision rejected BEFORE dispatch
  const connFresh = createTransactionalSqlDouble();
  connFresh.tables.football_provider_cache.set(ownedVerify[0].cacheKey, {
    cache_key: ownedVerify[0].cacheKey,
    payload: "[]",
    expires_at: "2099-01-01 00:00:00.000000",
    stale_until: "2099-01-02 00:00:00.000000",
    updated_at: "2026-12-09 00:00:00.000000",
  });
  const snapFresh = await captureDatabaseStateSnapshot(connFresh);
  assert.throws(() => assertNoOwnedKeyCollisions(snapFresh, ownedVerify), (err) => err instanceof CatalogueOwnershipCollisionError);

  // Expired cache-key collision ALSO rejected BEFORE dispatch (prevents silent refresh/overwrite!)
  const connExpired = createTransactionalSqlDouble();
  connExpired.tables.football_provider_cache.set(ownedVerify[1].cacheKey, {
    cache_key: ownedVerify[1].cacheKey,
    payload: "[]",
    expires_at: "2020-01-01 00:00:00.000000",
    stale_until: "2020-01-02 00:00:00.000000",
    updated_at: "2020-01-01 00:00:00.000000",
  });
  const snapExpired = await captureDatabaseStateSnapshot(connExpired);
  assert.throws(() => assertNoOwnedKeyCollisions(snapExpired, ownedVerify), (err) => err instanceof CatalogueOwnershipCollisionError);

  // Existing lease ownership collision rejected BEFORE dispatch
  const connLease = createTransactionalSqlDouble();
  connLease.tables.football_cache_leases.set(ownedVerify[2].cacheKey, {
    cache_key: ownedVerify[2].cacheKey,
    owner_hex: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    acquired_at: "2026-12-09 00:00:00.000000",
    lease_expires_at: "2026-12-09 00:01:00.000000",
  });
  const snapLease = await captureDatabaseStateSnapshot(connLease);
  assert.throws(() => assertNoOwnedKeyCollisions(snapLease, ownedVerify), (err) => err instanceof CatalogueOwnershipCollisionError);
});

test("P1.4.1-A2 explicit-ownership cleanup preserves concurrent unrelated cache/lease/quota rows, rolls back on DB failure, and protects primary CI database", async () => {
  const guard = assertSafeCatalogueCleanupEnvironment(VALID_CATALOGUE_ENV);
  const owned = deriveOwnedCatalogueCacheKeys(VALID_CATALOGUE_ENV, "inject-failure");

  // Reject unsafe targets (primary DB collision, prod DB, non-SHA256 owned key)
  assert.throws(
    () => assertSafeCatalogueCleanupEnvironment({ ...VALID_CATALOGUE_ENV, PRIMARY_INTEGRATION_DATABASE: "football_scores_test_catalogue_ci" }),
    /distinct from PRIMARY_INTEGRATION_DATABASE/,
  );
  assert.throws(
    () => assertSafeCatalogueCleanupEnvironment({ ...VALID_CATALOGUE_ENV, MYSQL_DATABASE: "football_scores_test_ci" }),
    /football_scores_test_catalogue_/,
  );

  // 1. Concurrent unrelated cache & lease rows created DURING verification must NEVER be deleted
  const conn = createTransactionalSqlDouble();
  await verifyLiveDatabaseIdentity(conn, guard);
  const preexistingKey = "1".repeat(64);
  conn.tables.football_provider_cache.set(preexistingKey, {
    cache_key: preexistingKey,
    payload: JSON.stringify([{ id: 777 }]),
    expires_at: "2026-12-10 00:00:00.000000",
    stale_until: "2026-12-11 00:00:00.000000",
    updated_at: "2026-12-09 00:00:00.000000",
  });
  conn.tables.football_api_usage_daily.set("unrelated-scope:2026-12-09", {
    quota_scope: "unrelated-scope",
    day: "2026-12-09",
    outbound_calls: 5,
    failed_calls: 0,
    successful_responses: 5,
    http_errors: 0,
    provider_errors: 0,
    network_errors: 0,
    timeouts: 0,
    provider_limit: 100,
    provider_remaining: 95,
    provider_minute_limit: 10,
    provider_minute_remaining: 5,
    last_call_at: "2026-12-09 00:00:00.000000",
    quota_observed_at: "2026-12-09 00:00:00.000000",
  });

  const baseline = await captureDatabaseStateSnapshot(conn);
  assertIsolatedScopeCleanBeforeTest(baseline, guard.quotaScope);
  assertNoOwnedKeyCollisions(baseline, owned);

  // Seed owned records + UNRELATED concurrent cache row and lease row created after baseline!
  const unrelatedConcurrentCacheKey = "9".repeat(64);
  const unrelatedConcurrentLeaseKey = "8".repeat(64);
  conn.tables.football_provider_cache.set(owned[0].cacheKey, {
    cache_key: owned[0].cacheKey,
    payload: JSON.stringify([{ name: "South Africa" }]),
    expires_at: "2026-12-16 00:00:00.000000",
    stale_until: "2027-01-08 00:00:00.000000",
    updated_at: "2026-12-09 00:05:00.000000",
  });
  conn.tables.football_cache_leases.set(owned[0].cacheKey, {
    cache_key: owned[0].cacheKey,
    owner_hex: "11111111111111111111111111111111",
    acquired_at: "2026-12-09 00:05:00.000000",
    lease_expires_at: "2026-12-09 00:05:30.000000",
  });
  conn.tables.football_provider_cache.set(unrelatedConcurrentCacheKey, {
    cache_key: unrelatedConcurrentCacheKey,
    payload: JSON.stringify([{ id: 888 }]),
    expires_at: "2026-12-10 00:00:00.000000",
    stale_until: "2026-12-11 00:00:00.000000",
    updated_at: "2026-12-09 00:05:01.000000",
  });
  conn.tables.football_cache_leases.set(unrelatedConcurrentLeaseKey, {
    cache_key: unrelatedConcurrentLeaseKey,
    owner_hex: "22222222222222222222222222222222",
    acquired_at: "2026-12-09 00:05:01.000000",
    lease_expires_at: "2026-12-09 00:05:31.000000",
  });
  conn.tables.football_quota_locks.set(guard.quotaScope, {
    quota_scope: guard.quotaScope,
    touched_at: "2026-12-09 00:05:00.000000",
  });

  await cleanupIsolatedCatalogueArtifacts(conn, { ownedCacheKeys: owned, quotaScope: guard.quotaScope });

  // Assert owned rows are gone, pre-existing rows intact, AND unrelated concurrent rows remain 100% INTACT
  assert.equal(conn.tables.football_provider_cache.has(owned[0].cacheKey), false);
  assert.equal(conn.tables.football_cache_leases.has(owned[0].cacheKey), false);
  assert.equal(conn.tables.football_quota_locks.has(guard.quotaScope), false);
  assert.equal(conn.tables.football_provider_cache.has(preexistingKey), true);
  assert.equal(conn.tables.football_api_usage_daily.has("unrelated-scope:2026-12-09"), true);
  assert.equal(conn.tables.football_provider_cache.has(unrelatedConcurrentCacheKey), true, "Unrelated concurrent cache row MUST NOT be deleted");
  assert.equal(conn.tables.football_cache_leases.has(unrelatedConcurrentLeaseKey), true, "Unrelated concurrent lease row MUST NOT be deleted");

  // And assertDatabaseStateRestored detects the unexpected concurrent rows via CatalogueIsolationViolationError
  const afterConcurrent = await captureDatabaseStateSnapshot(conn);
  assert.throws(
    () => assertDatabaseStateRestored(baseline, afterConcurrent, { quotaScope: guard.quotaScope, ownedCacheKeys: owned }),
    (err) => err instanceof CatalogueIsolationViolationError
      && err.details.unexpectedAdded.football_provider_cache.includes(unrelatedConcurrentCacheKey)
      && err.details.unexpectedAdded.football_cache_leases.includes(unrelatedConcurrentLeaseKey),
  );

  // 2. Pre-existing timestamp mutation detection (expires_at altered while payload & rowCount identical)
  conn.tables.football_provider_cache.delete(unrelatedConcurrentCacheKey);
  conn.tables.football_cache_leases.delete(unrelatedConcurrentLeaseKey);
  conn.tables.football_provider_cache.get(preexistingKey).expires_at = "2026-12-10 00:00:01.000000";
  const afterTimestampMutation = await captureDatabaseStateSnapshot(conn);
  assert.throws(
    () => assertDatabaseStateRestored(baseline, afterTimestampMutation, { quotaScope: guard.quotaScope, ownedCacheKeys: owned }),
    /mutated/,
  );

  // 3. Transaction rollback after deliberate DB operation failure inside cleanup
  const failingConn = createTransactionalSqlDouble({ failOnSqlSubstring: "DELETE FROM football_api_usage_daily" });
  failingConn.tables.football_provider_cache.set(owned[0].cacheKey, {
    cache_key: owned[0].cacheKey,
    payload: "[]",
    expires_at: "2026-12-16 00:00:00.000000",
    stale_until: "2027-01-08 00:00:00.000000",
    updated_at: "2026-12-09 00:05:00.000000",
  });
  failingConn.tables.football_api_attempts.set("cc33", {
    attempt_hex: "cc33",
    quota_scope: guard.quotaScope,
    state: "FINALISED",
  });
  await assert.rejects(
    () => cleanupIsolatedCatalogueArtifacts(failingConn, { ownedCacheKeys: owned, quotaScope: guard.quotaScope }),
    /Simulated DB failure/,
  );
  assert.ok(failingConn.sqlLog.includes("BEGIN") && failingConn.sqlLog.includes("ROLLBACK"));
  assert.equal(failingConn.tables.football_provider_cache.has(owned[0].cacheKey), true, "ROLLBACK must restore partially deleted cache row");
  assert.equal(failingConn.tables.football_api_attempts.has("cc33"), true, "ROLLBACK must restore partially deleted attempt row");

  // 4. Primary integration database unchanged proof + CI workflow wiring check
  const primaryConn = createTransactionalSqlDouble({ database: "football_scores_test_ci" });
  const primaryBefore = await captureDatabaseStateSnapshot(primaryConn);
  const primaryAfterOk = await captureDatabaseStateSnapshot(primaryConn);
  assert.doesNotThrow(() => assertPrimaryDatabaseUnchanged(primaryBefore, primaryAfterOk, "football_scores_test_ci"));
  primaryConn.tables.football_quota_locks.set("unexpected", { quota_scope: "unexpected", touched_at: "2026-12-09 00:00:00.000000" });
  const primaryAfterMutated = await captureDatabaseStateSnapshot(primaryConn);
  assert.throws(() => assertPrimaryDatabaseUnchanged(primaryBefore, primaryAfterMutated, "football_scores_test_ci"), /row count changed/);

  for (const wfPath of [".github/workflows/mariadb-integration.yml", ".github/workflows/mysql84-integration.yml"]) {
    const wf = readFileSync(wfPath, "utf8");
    assert.match(wf, /football_scores_test_catalogue_ci/);
    assert.match(wf, /PRIMARY_INTEGRATION_DATABASE=football_scores_test_ci/);
    assert.doesNotMatch(wf, /DROP DATABASE.*football_scores_test_catalogue_ci/i);
  }
});

test("P1.4.1-B fail-closed attempt settling handles immediate, delayed, timeout, late-finalisation, and DB error cases without unsafe cleanup", async () => {
  const scope = VALID_CATALOGUE_ENV.FOOTBALL_QUOTA_SCOPE;
  const makeDeterministicClock = () => {
    let now = 10_000;
    return {
      clock: () => now,
      sleep: async (ms) => { now += ms; },
    };
  };

  // 1. Immediate quiescence
  const connImmediate = createTransactionalSqlDouble();
  const imm = await waitForIsolatedAttemptsSettled(connImmediate, scope, { ...makeDeterministicClock(), timeoutMs: 500, pollMs: 50 });
  assert.equal(imm.settled, true);
  assert.equal(imm.pendingCount, 0);
  assert.equal(imm.polls, 1);

  // 2. Delayed successful finalisation (settles on 3rd poll before deadline)
  const connDelayed = createTransactionalSqlDouble();
  connDelayed.tables.football_api_attempts.set("d1", { attempt_hex: "d1", quota_scope: scope, state: "DISPATCHED" });
  let delayedPolls = 0;
  const delayedClock = makeDeterministicClock();
  const delayedRes = await waitForIsolatedAttemptsSettled(
    connDelayed,
    scope,
    {
      timeoutMs: 500,
      pollMs: 50,
      clock: delayedClock.clock,
      sleep: async (ms) => {
        delayedPolls += 1;
        await delayedClock.sleep(ms);
        if (delayedPolls === 2) {
          connDelayed.tables.football_api_attempts.get("d1").state = "FINALISED";
        }
      },
    },
  );
  assert.equal(delayedRes.settled, true);
  assert.equal(delayedRes.polls, 3);

  // 3. Permanently pending RESERVED attempt -> throws CatalogueQuiescenceTimeoutError & prevents cleanup
  const connReserved = createTransactionalSqlDouble();
  connReserved.tables.football_api_attempts.set("r1", { attempt_hex: "r1", quota_scope: scope, state: "RESERVED" });
  let cleanupCalledOnTimeout = false;
  await assert.rejects(
    async () => {
      await waitForIsolatedAttemptsSettled(connReserved, scope, { ...makeDeterministicClock(), timeoutMs: 200, pollMs: 50 });
      cleanupCalledOnTimeout = true;
    },
    (err) => err instanceof CatalogueQuiescenceTimeoutError
      && err.details.pendingCount === 1
      && err.details.stateCounts.RESERVED === 1
      && err.details.stateCounts.DISPATCHED === 0,
  );
  assert.equal(cleanupCalledOnTimeout, false, "Destructive cleanup MUST NOT run after quiescence timeout");

  // 4. Permanently pending DISPATCHED attempts -> reports exact state counts
  const connDispatched = createTransactionalSqlDouble();
  connDispatched.tables.football_api_attempts.set("p1", { attempt_hex: "p1", quota_scope: scope, state: "DISPATCHED" });
  connDispatched.tables.football_api_attempts.set("p2", { attempt_hex: "p2", quota_scope: scope, state: "DISPATCHED" });
  await assert.rejects(
    () => waitForIsolatedAttemptsSettled(connDispatched, scope, { ...makeDeterministicClock(), timeoutMs: 150, pollMs: 50 }),
    (err) => err instanceof CatalogueQuiescenceTimeoutError
      && err.details.pendingCount === 2
      && err.details.stateCounts.DISPATCHED === 2,
  );

  // 5. Late finalisation just before deadline succeeds; finalisation after deadline fails closed
  const connEdgeBefore = createTransactionalSqlDouble();
  connEdgeBefore.tables.football_api_attempts.set("e1", { attempt_hex: "e1", quota_scope: scope, state: "DISPATCHED" });
  const cBefore = makeDeterministicClock();
  const resBefore = await waitForIsolatedAttemptsSettled(connEdgeBefore, scope, {
    timeoutMs: 100,
    pollMs: 50,
    clock: cBefore.clock,
    sleep: async (ms) => {
      await cBefore.sleep(ms);
      if (cBefore.clock() >= 10_100) connEdgeBefore.tables.football_api_attempts.get("e1").state = "FINALISED";
    },
  });
  assert.equal(resBefore.settled, true);

  const connEdgeAfter = createTransactionalSqlDouble();
  connEdgeAfter.tables.football_api_attempts.set("e2", { attempt_hex: "e2", quota_scope: scope, state: "DISPATCHED" });
  const cAfter = makeDeterministicClock();
  await assert.rejects(
    () => waitForIsolatedAttemptsSettled(connEdgeAfter, scope, {
      timeoutMs: 100,
      pollMs: 50,
      clock: cAfter.clock,
      sleep: async (ms) => {
        await cAfter.sleep(ms);
        if (cAfter.clock() > 10_100) connEdgeAfter.tables.football_api_attempts.get("e2").state = "FINALISED";
      },
    }),
    (err) => err instanceof CatalogueQuiescenceTimeoutError,
  );

  // 6. Database polling failure propagates directly (never swallowed)
  const connPollErr = createTransactionalSqlDouble({ failOnSqlSubstring: "SELECT state, COUNT(*) AS amount" });
  await assert.rejects(
    () => waitForIsolatedAttemptsSettled(connPollErr, scope, { ...makeDeterministicClock(), timeoutMs: 200, pollMs: 50 }),
    /Simulated DB failure/,
  );

  // 7. Injected verification error remains distinct from timeout/isolation errors
  assert.equal(new CatalogueInjectedVerificationError().code, "CATALOGUE_INJECTED_FAILURE");
});

test("P1.4.1-C in-process sentinel rejects stripped profiles and unapproved profile names while stripping hostile inherited env", () => {
  const tsxCli = resolveTsxCliPath();
  const sentinelFile = "src/lib/environment-profile-sentinel.test.mjs";

  // 1. Deliberately stripped mariadb-tcp-ci profile MUST FAIL the in-process sentinel
  const strippedEnv = buildProfileEnvironment(resolveApprovedProfile("mariadb-tcp-ci"), process.env);
  delete strippedEnv.DATABASE_PROVIDER;
  const strippedRun = spawnSync(process.execPath, [tsxCli, "--test", sentinelFile], {
    env: strippedEnv,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.notEqual(strippedRun.status, 0, "Stripped profile variable MUST fail the in-process sentinel");
  assert.match(`${strippedRun.stdout}\n${strippedRun.stderr}`, /DATABASE_PROVIDER was stripped or altered/);

  // 2. Unapproved profile name MUST FAIL the in-process sentinel
  const badProfileEnv = { ...buildProfileEnvironment(resolveApprovedProfile("clean"), process.env), FOOTBALL_TEST_PROFILE: "not-approved" };
  const badRun = spawnSync(process.execPath, [tsxCli, "--test", sentinelFile], {
    env: badProfileEnv,
    encoding: "utf8",
    windowsHide: true,
  });
  assert.notEqual(badRun.status, 0, "Unapproved FOOTBALL_TEST_PROFILE MUST fail the in-process sentinel");

  // 3. Hostile inherited credentials are stripped by buildProfileEnvironment before tsx starts
  const hostile = {
    ...process.env,
    FOOTBALL_TEST_PROFILE: "hijacked-profile",
    API_FOOTBALL_KEY: "real-prod-secret-999999",
    API_FOOTBALL_BASE_URL: "https://v3.football.api-sports.io",
    MYSQL_HOST: "prod.hostinger.example",
    MYSQL_PASSWORD: "real-db-password",
    GOOGLE_APPLICATION_CREDENTIALS: "/etc/gcp/prod-key.json",
    CRON_SECRET: "real-prod-cron",
  };
  for (const profile of APPROVED_TEST_PROFILES) {
    const cleanProfileEnv = buildProfileEnvironment(profile, hostile);
    assert.equal(cleanProfileEnv.FOOTBALL_TEST_PROFILE, profile.name);
    assert.equal(cleanProfileEnv.API_FOOTBALL_BASE_URL, undefined);
    assert.equal(cleanProfileEnv.MYSQL_PASSWORD, undefined);
    assert.equal(cleanProfileEnv.GOOGLE_APPLICATION_CREDENTIALS, undefined);
    assert.equal(cleanProfileEnv.CRON_SECRET, undefined);
    assert.notEqual(cleanProfileEnv.API_FOOTBALL_KEY, hostile.API_FOOTBALL_KEY);
    assert.notEqual(cleanProfileEnv.MYSQL_HOST, hostile.MYSQL_HOST);
  }
});
