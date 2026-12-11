import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { cacheKey } from "./football-cache.ts";
import { footballQuotaScope } from "./football-persistence.ts";
import { createFootballRequester } from "./football-request.ts";
import { syntheticProviderPolicy } from "./football-synthetic-provider.ts";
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
  ISOLATED_CATALOGUE_SCOPE_PATTERN,
  isValidIsolatedCatalogueScope,
  MAX_QUOTA_SCOPE_LENGTH,
  validateCataloguePersistenceReportJson,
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
  FOOTBALL_QUOTA_SCOPE: "mariadb-m3-catalogue-persistence-ci-mariadb-999",
};

test("P1.4.1-A1 canonical owned cache keys match production cacheKey() bit-for-bit and reject pre-existing fresh, expired, and lease collisions", async () => {
  const namespace = buildCanonicalCacheNamespace(VALID_CATALOGUE_ENV);
  const ownedVerify = deriveOwnedCatalogueCacheKeys(VALID_CATALOGUE_ENV, "verify");
  const ownedInject = deriveOwnedCatalogueCacheKeys(VALID_CATALOGUE_ENV, "inject-failure");
  assert.equal(ownedVerify.length, 10);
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

function extractWorkflowCatalogueCiEnv(workflowPath, simulatedRunId) {
  const raw = readFileSync(workflowPath, "utf8");
  const lines = raw.split(/\r?\n/);
  const env = {};
  let inJobEnv = false;
  let envIndent = -1;
  for (const line of lines) {
    if (!inJobEnv) {
      const m = line.match(/^(    )env:\s*$/);
      if (m) {
        inJobEnv = true;
        envIndent = m[1].length;
      }
      continue;
    }
    if (line.trim() === "" || line.trim().startsWith("#")) continue;
    const indentMatch = line.match(/^(\s*)/);
    const indent = indentMatch ? indentMatch[1].length : 0;
    if (indent <= envIndent) break;
    const kv = line.trim().match(/^([A-Z0-9_]+):\s*(.*)$/);
    if (kv) {
      env[kv[1]] = kv[2].trim().replace(/^["']|["']$/g, "");
    }
  }

  const scopeMatch = raw.match(/CATALOGUE_SCOPE="([^"]+)"/);
  assert.ok(scopeMatch, `Expected CATALOGUE_SCOPE definition in ${workflowPath}`);
  const resolvedScope = scopeMatch[1].replace(/\$\{GITHUB_RUN_ID\}/g, String(simulatedRunId));

  // Verify the workflow uses the exact same $CATALOGUE_SCOPE on the port-3215 app AND both verifier runs
  assert.match(raw, /MYSQL_DATABASE=football_scores_test_catalogue_ci\s+FOOTBALL_QUOTA_SCOPE="\$CATALOGUE_SCOPE"\s+setsid npm run start -- -p 3215/);
  assert.match(raw, /MYSQL_DATABASE=football_scores_test_catalogue_ci\s+PRIMARY_INTEGRATION_DATABASE=football_scores_test_ci\s+FOOTBALL_QUOTA_SCOPE="\$CATALOGUE_SCOPE"\s+npm run test:catalogue:persistence --silent -- --mode=verify/);
  assert.match(raw, /MYSQL_DATABASE=football_scores_test_catalogue_ci\s+PRIMARY_INTEGRATION_DATABASE=football_scores_test_ci\s+FOOTBALL_QUOTA_SCOPE="\$CATALOGUE_SCOPE"\s+npm run test:catalogue:persistence --silent -- --mode=inject-failure/);

  return {
    ...env,
    MYSQL_DATABASE: "football_scores_test_catalogue_ci",
    PRIMARY_INTEGRATION_DATABASE: "football_scores_test_ci",
    FOOTBALL_QUOTA_SCOPE: resolvedScope,
  };
}

function assertProductionQuotaScopeValid(scope) {
  const prev = process.env.FOOTBALL_QUOTA_SCOPE;
  process.env.FOOTBALL_QUOTA_SCOPE = scope;
  try {
    assert.equal(footballQuotaScope(), scope);
  } finally {
    if (prev === undefined) delete process.env.FOOTBALL_QUOTA_SCOPE;
    else process.env.FOOTBALL_QUOTA_SCOPE = prev;
  }
}

test("P1.6.1-A cross-policy workflow-derived validation aligns syntheticProviderPolicy(), assertSafeCatalogueCleanupEnvironment(), and VARCHAR(100) schema limits", async () => {
  // 0. Verify schema VARCHAR(100) column limit matches MAX_QUOTA_SCOPE_LENGTH across all 3 quota tables
  const migrationSql = readFileSync("mariadb/migrations/002_cache_and_quota.sql", "utf8");
  const quotaColumnDefs = [...migrationSql.matchAll(/quota_scope\s+VARCHAR\((\d+)\)/g)].map((m) => Number(m[1]));
  assert.deepEqual(quotaColumnDefs, [100, 100, 100]);
  assert.equal(MAX_QUOTA_SCOPE_LENGTH, 100);

  // Derive actual MariaDB and MySQL 8.4 catalogue CI configurations directly from the checked-in workflow YAML files
  const mariadbCiEnv = extractWorkflowCatalogueCiEnv(".github/workflows/mariadb-integration.yml", "48283551301");
  const mysqlCiEnv = extractWorkflowCatalogueCiEnv(".github/workflows/mysql84-integration.yml", "48283551088");

  assert.equal(mariadbCiEnv.FOOTBALL_QUOTA_SCOPE, "mariadb-m3-catalogue-persistence-ci-mariadb-48283551301");
  assert.equal(mysqlCiEnv.FOOTBALL_QUOTA_SCOPE, "mariadb-m3-catalogue-persistence-ci-mysql84-48283551088");
  assert.ok(mariadbCiEnv.FOOTBALL_QUOTA_SCOPE.length <= MAX_QUOTA_SCOPE_LENGTH);
  assert.ok(mysqlCiEnv.FOOTBALL_QUOTA_SCOPE.length <= MAX_QUOTA_SCOPE_LENGTH);

  // 1. Valid MariaDB catalogue CI scope passes BOTH syntheticProviderPolicy() and assertSafeCatalogueCleanupEnvironment()
  const mariadbPolicy = syntheticProviderPolicy(mariadbCiEnv);
  const mariadbGuard = assertSafeCatalogueCleanupEnvironment(mariadbCiEnv);
  assert.deepEqual(mariadbPolicy, { mode: "synthetic-loopback", origin: "http://127.0.0.1:4310", environment: "ci" });
  assert.equal(mariadbGuard.quotaScope, mariadbCiEnv.FOOTBALL_QUOTA_SCOPE);
  assertProductionQuotaScopeValid(mariadbCiEnv.FOOTBALL_QUOTA_SCOPE);

  // 2. Valid MySQL 8.4 catalogue CI scope passes BOTH policies
  const mysqlPolicy = syntheticProviderPolicy(mysqlCiEnv);
  const mysqlGuard = assertSafeCatalogueCleanupEnvironment(mysqlCiEnv);
  assert.deepEqual(mysqlPolicy, { mode: "synthetic-loopback", origin: "http://127.0.0.1:4310", environment: "ci" });
  assert.equal(mysqlGuard.quotaScope, mysqlCiEnv.FOOTBALL_QUOTA_SCOPE);
  assertProductionQuotaScopeValid(mysqlCiEnv.FOOTBALL_QUOTA_SCOPE);

  // 3. Valid dedicated local catalogue test scope (including exact 100-char boundary) passes BOTH policies
  const localTestEnv = {
    ...mariadbCiEnv,
    CI: undefined,
    CATALOGUE_PERSISTENCE_LOCAL_TEST: "true",
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-catalogue-persistence-test-local-01",
  };
  assert.equal(syntheticProviderPolicy(localTestEnv)?.environment, "ci");
  assert.equal(assertSafeCatalogueCleanupEnvironment(localTestEnv).quotaScope, localTestEnv.FOOTBALL_QUOTA_SCOPE);
  assertProductionQuotaScopeValid(localTestEnv.FOOTBALL_QUOTA_SCOPE);

  const exactMaxScope = `mariadb-m3-catalogue-persistence-test-${"a".repeat(62)}`;
  assert.equal(exactMaxScope.length, 100);
  assert.equal(isValidIsolatedCatalogueScope(exactMaxScope), true);
  assert.equal(syntheticProviderPolicy({ ...localTestEnv, FOOTBALL_QUOTA_SCOPE: exactMaxScope })?.environment, "ci");
  assert.equal(assertSafeCatalogueCleanupEnvironment({ ...localTestEnv, FOOTBALL_QUOTA_SCOPE: exactMaxScope }).quotaScope, exactMaxScope);
  assertProductionQuotaScopeValid(exactMaxScope);

  // 4. Old incompatible catalogue-persistence-ci scope fails BOTH syntheticProviderPolicy() and cleanup guard
  const oldIncompatibleEnv = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: "catalogue-persistence-ci-mariadb-48283551301" };
  assert.throws(() => syntheticProviderPolicy(oldIncompatibleEnv), /Synthetic provider mode requires an isolated quota scope/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment(oldIncompatibleEnv), /FOOTBALL_QUOTA_SCOPE/);

  // 5. Default or shared quota scope fails BOTH policies
  const defaultScopeEnv = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: "api-football-default" };
  assert.throws(() => syntheticProviderPolicy(defaultScopeEnv), /Synthetic provider mode requires an isolated quota scope/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment(defaultScopeEnv), /FOOTBALL_QUOTA_SCOPE/);

  // 6. Ordinary mariadb-m3-ci / mariadb-m3-mysql84-ci scopes pass syntheticProviderPolicy() (valid G5 scopes)
  //    but MUST FAIL assertSafeCatalogueCleanupEnvironment() (cleanup guard does not accept arbitrary mariadb-m3 scopes)
  for (const ordinaryScope of ["mariadb-m3-ci", "mariadb-m3-mysql84-ci", "mariadb-m3-arbitrary-scope"]) {
    const envWithOrdinaryScope = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: ordinaryScope };
    assert.equal(syntheticProviderPolicy(envWithOrdinaryScope)?.environment, "ci");
    assert.throws(() => assertSafeCatalogueCleanupEnvironment(envWithOrdinaryScope), /FOOTBALL_QUOTA_SCOPE/);
  }

  // 7. Empty or whitespace-only scope fails BOTH policies
  for (const emptyScope of ["", "   "]) {
    const emptyEnv = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: emptyScope };
    assert.throws(() => syntheticProviderPolicy(emptyEnv), /Synthetic provider configuration is incomplete/);
    assert.throws(() => assertSafeCatalogueCleanupEnvironment(emptyEnv), /FOOTBALL_QUOTA_SCOPE/);
  }

  // 8. Malformed scope fails cleanup guard AND production footballQuotaScope()
  for (const malformedScope of [
    "mariadb-m3-catalogue-persistence-ci-bad scope!",
    "mariadb-m3-catalogue-persistence-ci-../escape",
    "mariadb-m3-catalogue-persistence-prod-123",
  ]) {
    const malformedEnv = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: malformedScope };
    assert.throws(() => assertSafeCatalogueCleanupEnvironment(malformedEnv), /FOOTBALL_QUOTA_SCOPE/);
    if (malformedScope.includes(" ") || malformedScope.includes("/")) {
      assert.throws(() => assertProductionQuotaScopeValid(malformedScope), /FOOTBALL_QUOTA_SCOPE is invalid/);
    }
  }

  // 9. Hosted staging scope fails cleanup guard (and isolated CI synthetic policy; hosted flag also rejected by cleanup guard)
  const hostingerScopeInCi = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: "hostinger-stage-01" };
  assert.throws(() => syntheticProviderPolicy(hostingerScopeInCi), /Synthetic provider mode requires an isolated quota scope/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment(hostingerScopeInCi), /FOOTBALL_QUOTA_SCOPE/);
  assert.throws(
    () => assertSafeCatalogueCleanupEnvironment({ ...mariadbCiEnv, MARIADB_HOSTED_STAGING_AUTHORISED: "true" }),
    /hosted staging/,
  );

  // 10. Google Cloud synthetic scope fails cleanup guard (and isolated CI synthetic policy)
  const gcpScopeInCi = { ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: "gcp-dev-container-protected" };
  assert.throws(() => syntheticProviderPolicy(gcpScopeInCi), /Synthetic provider mode requires an isolated quota scope/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment(gcpScopeInCi), /FOOTBALL_QUOTA_SCOPE/);
  assert.throws(
    () => assertSafeCatalogueCleanupEnvironment({ ...mariadbCiEnv, CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED: "true" }),
    /Cloud SQL/,
  );

  // 11. Excessively long scope (> VARCHAR(100)) fails cleanup guard AND production footballQuotaScope()
  for (const oversizedScope of [
    `mariadb-m3-catalogue-persistence-test-${"a".repeat(63)}`, // 101 chars
    `mariadb-m3-catalogue-persistence-ci-${"b".repeat(65)}`,   // 101 chars
  ]) {
    assert.equal(oversizedScope.length, 101);
    assert.equal(ISOLATED_CATALOGUE_SCOPE_PATTERN.test(oversizedScope), false);
    assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...mariadbCiEnv, FOOTBALL_QUOTA_SCOPE: oversizedScope }), /FOOTBALL_QUOTA_SCOPE/);
    assert.throws(() => assertProductionQuotaScopeValid(oversizedScope), /FOOTBALL_QUOTA_SCOPE is invalid/);
  }

  // 12. Reproduce the actual requester flow: old scope rejects before fetch; corrected scope dispatches to loopback synthetic origin only
  const observedUrls = [];
  const stubFetch = async (url) => {
    observedUrls.push(String(url));
    return new Response(JSON.stringify({ response: [{ name: "South Africa", code: "ZA", flag: null }], errors: [] }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        "x-football-synthetic": "true",
        "x-ratelimit-requests-limit": "100",
        "x-ratelimit-requests-remaining": "99",
      },
    });
  };
  const baseDeps = {
    fetch: stubFetch,
    readCache: async () => null,
    writeCache: async () => {},
    recordAttempt: () => {},
    recordOutcome: async () => {},
  };
  const countriesReq = {
    url: new URL("http://127.0.0.1:4310/countries"),
    apiKey: "integration-test-key",
    pathname: "/countries",
    params: {},
    cacheKey: "p161-countries-test-key",
    persistence: false,
    ttlSeconds: 604800,
    staleSeconds: 2592000,
  };

  const oldRequester = createFootballRequester({ ...baseDeps, env: oldIncompatibleEnv });
  await assert.rejects(
    () => oldRequester(countriesReq),
    /Synthetic provider mode requires an isolated quota scope/,
  );
  assert.equal(observedUrls.length, 0, "Rejected old scope must never invoke outbound fetch");

  const fixedRequester = createFootballRequester({ ...baseDeps, env: mariadbCiEnv });
  const countries = await fixedRequester(countriesReq);
  assert.equal(countries.length, 1);
  assert.equal(observedUrls.length, 1);
  assert.equal(observedUrls[0], "http://127.0.0.1:4310/countries");
});

test("P1.6.1-B strict catalogue JSON report validator and workflow stdout/stderr separation", () => {
  const verifyLabels = [
    "countries",
    "leagues",
    "seasons",
    "timezones",
    "league-9001-rounds",
    "league-9001-fixtures",
    "fixtures-2026-12-07",
    "fixtures-2026-12-08",
    "match-910001-detail",
    "match-910001-h2h",
  ];
  const injectLabels = ["countries", "leagues", "seasons", "timezones"];
  const verifyKeys = new Map(
    deriveOwnedCatalogueCacheKeys(process.env, "verify").map((entry) => [entry.label, entry.cacheKey]),
  );
  const injectKeys = new Map(
    deriveOwnedCatalogueCacheKeys(process.env, "inject-failure").map((entry) => [entry.label, entry.cacheKey]),
  );
  const validVerifyReport = {
    ok: true,
    mode: "verify",
    engine: "mariadb",
    catalogueDatabase: "football_scores_test_catalogue_ci",
    primaryDatabaseVerifiedUnchanged: true,
    primaryDatabase: "football_scores_test_ci",
    quotaScope: "mariadb-m3-catalogue-persistence-ci-mariadb-48283551301",
    ownedCacheKeyLabels: verifyLabels,
    ownedCacheKeys: verifyLabels.map((label) => ({ label, cacheKey: verifyKeys.get(label) })),
    ownedKeysVerified: 10,
    providerRequests: {
      "/countries?": 1,
      "/leagues?": 1,
      "/leagues/seasons?": 1,
      "/timezone?": 1,
      "/fixtures/rounds?dates=true&league=9001&season=2026": 1,
      "/fixtures?from=2026-11-24&league=9001&season=2026&timezone=UTC&to=2027-01-07": 1,
      "/fixtures?date=2026-12-07&timezone=UTC": 1,
      "/fixtures?date=2026-12-08&timezone=UTC": 1,
      "/fixtures?id=910001": 1,
      "/fixtures/headtohead?h2h=9201-9202&last=10": 1,
    },
    matchDetailCacheReuse: {
      fixtureId: 910001,
      coldProviderCount: 1,
      warmProviderCount: 1,
      coldDataFetchedAt: "2026-12-08T12:00:00.000Z",
      warmDataFetchedAt: "2026-12-08T12:00:00.000Z",
      preservedDataFetchedAt: true,
      warmSource: "persistent-cache",
    },
    h2hCacheReuse: {
      h2hPair: "9201-9202",
      coldProviderCount: 1,
      warmProviderCount: 1,
      coldDataFetchedAt: "2026-12-08T12:00:01.000Z",
      warmDataFetchedAt: "2026-12-08T12:00:01.000Z",
      preservedDataFetchedAt: true,
      warmSource: "persistent-cache",
    },
    cleanup: {
      ownedKeysTargeted: 10,
      deleted: { football_provider_cache: 10, football_cache_leases: 0, football_api_attempts: 10, football_api_usage_daily: 1, football_quota_locks: 1 },
    },
    injectedFailureObserved: false,
    quiescence: { settled: true, pendingCount: 0, stateCounts: { RESERVED: 0, DISPATCHED: 0 }, polls: 1, elapsedMs: 5 },
    cleanupExecuted: true,
    before: { tableDigests: { football_provider_cache: "abc", football_api_attempts: "def" } },
    after: { tableDigests: { football_provider_cache: "abc", football_api_attempts: "def" } },
  };
  const validInjectReport = {
    ok: true,
    mode: "inject-failure",
    engine: "mariadb",
    catalogueDatabase: "football_scores_test_catalogue_ci",
    primaryDatabaseVerifiedUnchanged: true,
    primaryDatabase: "football_scores_test_ci",
    quotaScope: "mariadb-m3-catalogue-persistence-ci-mariadb-48283551301",
    ownedCacheKeyLabels: injectLabels,
    ownedCacheKeys: injectLabels.map((label) => ({ label, cacheKey: injectKeys.get(label) })),
    cleanup: {
      ownedKeysTargeted: 4,
      deleted: { football_provider_cache: 4, football_cache_leases: 0, football_api_attempts: 4, football_api_usage_daily: 1, football_quota_locks: 1 },
    },
    injectedFailureObserved: true,
    quiescence: { settled: true, pendingCount: 0, stateCounts: { RESERVED: 0, DISPATCHED: 0 }, polls: 1, elapsedMs: 5 },
    cleanupExecuted: true,
    before: { tableDigests: { football_provider_cache: "abc", football_api_attempts: "def" } },
    after: { tableDigests: { football_provider_cache: "abc", football_api_attempts: "def" } },
  };

  assert.equal(validateCataloguePersistenceReportJson(JSON.stringify(validVerifyReport, null, 2), "verify").ok, true);
  assert.equal(validateCataloguePersistenceReportJson(JSON.stringify(validInjectReport, null, 2), "inject-failure").injectedFailureObserved, true);

  // Reject empty output, npm lifecycle banners, stderr contamination, malformed JSON, and invariant violations
  assert.throws(() => validateCataloguePersistenceReportJson("", "verify"), /empty/);
  assert.throws(
    () => validateCataloguePersistenceReportJson(`> live-sports-app@0.3.0 test:catalogue:persistence\n\n${JSON.stringify(validVerifyReport)}`, "verify"),
    /not clean JSON/,
  );
  assert.throws(() => validateCataloguePersistenceReportJson("{not-json}", "verify"), /JSON\.parse/);
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify({ ...validVerifyReport, ok: false }), "verify"),
    /ok must be true/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify({ ...validVerifyReport, quotaScope: "catalogue-persistence-ci-mariadb-1" }), "verify"),
    /not a valid isolated catalogue scope/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify({ ...validVerifyReport, cleanupExecuted: false }), "verify"),
    /cleanupExecuted=true/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify({ ...validVerifyReport, primaryDatabaseVerifiedUnchanged: false }), "verify"),
    /primaryDatabaseVerifiedUnchanged=true/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(
      JSON.stringify({ ...validVerifyReport, after: { tableDigests: { football_provider_cache: "CHANGED", football_api_attempts: "def" } } }),
      "verify",
    ),
    /tableDigests must match/,
  );
  assert.throws(
    () => validateCataloguePersistenceReportJson(JSON.stringify({ ...validInjectReport, injectedFailureObserved: false }), "inject-failure"),
    /injectedFailureObserved=true/,
  );

  // Verify both database workflows separate stdout JSON from stderr logs, suppress npm banners, validate JSON, and clean broken JSON on failure
  for (const [wfPath, artDir] of [
    [".github/workflows/mariadb-integration.yml", "artifacts/mariadb"],
    [".github/workflows/mysql84-integration.yml", "artifacts/mysql84"],
  ]) {
    const wf = readFileSync(wfPath, "utf8");
    assert.ok(wf.includes(`--silent -- --mode=verify > ${artDir}/catalogue-persistence.json 2> ${artDir}/catalogue-persistence.stderr.log`), `${wfPath} must separate verify stdout/stderr`);
    assert.ok(wf.includes(`--silent -- --mode=inject-failure > ${artDir}/catalogue-persistence-failure-cleanup.json 2> ${artDir}/catalogue-persistence-failure-cleanup.stderr.log`), `${wfPath} must separate inject-failure stdout/stderr`);
    assert.ok(wf.includes(`node scripts/verify-catalogue-persistence.mjs --validate-report=verify ${artDir}/catalogue-persistence.json`), `${wfPath} must validate verify JSON report`);
    assert.ok(wf.includes(`node scripts/verify-catalogue-persistence.mjs --validate-report=inject-failure ${artDir}/catalogue-persistence-failure-cleanup.json`), `${wfPath} must validate inject-failure JSON report`);
    assert.ok(wf.includes(`rm -f ${artDir}/catalogue-persistence.json`), `${wfPath} must remove broken verify JSON on failure`);
    assert.ok(wf.includes(`rm -f ${artDir}/catalogue-persistence-failure-cleanup.json`), `${wfPath} must remove broken inject-failure JSON on failure`);
    assert.doesNotMatch(wf, /2>&1 \| tee .*catalogue-persistence.*\.json/, `${wfPath} must never merge stderr into JSON artifacts`);
  }
});
