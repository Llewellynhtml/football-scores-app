import assert from "node:assert/strict";
import crypto from "node:crypto";
import { requireIsolatedLocalMariaDb, requireLoopbackMockProvider } from "./mariadb-local-guard.mjs";

export const ISOLATED_CATALOGUE_DATABASE_PATTERN = /^football_scores_test_catalogue_[a-z0-9_]+$/i;
export const MAX_QUOTA_SCOPE_LENGTH = 100;
export const ISOLATED_CATALOGUE_SCOPE_PATTERN = /^mariadb-m3-catalogue-persistence-(?:test|ci)-[A-Za-z0-9_.:-]{1,62}$/;
const SHA256_HEX_PATTERN = /^[a-f0-9]{64}$/;

const FORBIDDEN_SCOPES = new Set([
  "api-football-default",
  "mariadb-m3-ci",
  "mariadb-m3-mysql84-ci",
  "mariadb-m3-build",
  "mariadb-m3-mysql84-build",
  "mariadb-m3-container-ci",
]);

export function isValidIsolatedCatalogueScope(quotaScope) {
  return (
    typeof quotaScope === "string"
    && quotaScope.length > 0
    && quotaScope.length <= MAX_QUOTA_SCOPE_LENGTH
    && ISOLATED_CATALOGUE_SCOPE_PATTERN.test(quotaScope)
    && !FORBIDDEN_SCOPES.has(quotaScope)
  );
}

export class CatalogueInjectedVerificationError extends Error {
  constructor(message = "INJECTED_ASSERTION_FAILURE_AFTER_DURABLE_WRITES") {
    super(message);
    this.name = "CatalogueInjectedVerificationError";
    this.code = "CATALOGUE_INJECTED_FAILURE";
  }
}

export class CatalogueOwnershipCollisionError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "CatalogueOwnershipCollisionError";
    this.code = "CATALOGUE_OWNERSHIP_COLLISION";
    this.details = details;
  }
}

export class CatalogueQuiescenceTimeoutError extends Error {
  constructor({ quotaScope, pendingCount, stateCounts, elapsedMs, timeoutMs }) {
    super(
      `Catalogue verification quiescence timed out after ${elapsedMs}ms (limit ${timeoutMs}ms): `
      + `${pendingCount} pending attempt(s) remain in scope "${quotaScope}" `
      + `(RESERVED=${stateCounts.RESERVED ?? 0}, DISPATCHED=${stateCounts.DISPATCHED ?? 0}). `
      + "Refusing destructive cleanup.",
    );
    this.name = "CatalogueQuiescenceTimeoutError";
    this.code = "CATALOGUE_QUIESCENCE_TIMEOUT";
    this.details = { quotaScope, pendingCount, stateCounts, elapsedMs, timeoutMs };
  }
}

export class CatalogueIsolationViolationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "CatalogueIsolationViolationError";
    this.code = "CATALOGUE_ISOLATION_VIOLATION";
    this.details = details;
  }
}

function sha256Hex(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function stableJson(value) {
  return JSON.stringify(value);
}

function shiftIsoDate(isoDate, deltaDays) {
  const [year, month, day] = isoDate.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day + deltaDays));
  return shifted.toISOString().slice(0, 10);
}

/**
 * Computes the exact production cache namespace matching src/lib/football-config.ts
 * footballCacheNamespace(). Verified bit-for-bit in automated tests.
 */
export function buildCanonicalCacheNamespace(env = process.env) {
  const rawMode = (env.API_FOOTBALL_DATA_MODE ?? env.API_FOOTBALL_PLAN ?? "free").trim().toLowerCase();
  const mode = ["current", "paid", "pro", "ultra", "mega"].includes(rawMode) ? "current" : "free";
  const rawFreeSeason = env.API_FOOTBALL_FREE_SEASON?.trim();
  const freeSeason = rawFreeSeason ? Number(rawFreeSeason) : null;
  const baseUrl = env.API_FOOTBALL_BASE_URL ?? "https://v3.football.api-sports.io";
  const providerOrigin = new URL(baseUrl).origin;
  return JSON.stringify({
    schema: 2,
    providerOrigin,
    mode,
    freeSeason,
    freeDateFrom: env.API_FOOTBALL_FREE_DATE_FROM ?? null,
    freeDateTo: env.API_FOOTBALL_FREE_DATE_TO ?? null,
    fixtureBatching: env.API_FOOTBALL_FIXTURE_BATCHING_ENABLED?.trim().toLowerCase() === "true",
  });
}

/**
 * Computes the exact production cache key matching src/lib/football-cache.ts cacheKey().
 */
export function canonicalCacheKey(pathname, params, namespace) {
  const sorted = Object.entries(params)
    .filter(([, value]) => value !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return sha256Hex(JSON.stringify([namespace, pathname, sorted]));
}

/**
 * Derives the exact set of cache keys owned by the catalogue persistence verifier
 * BEFORE any test request is dispatched. Ownership is never inferred from a global
 * snapshot diff.
 */
export function deriveOwnedCatalogueCacheKeys(env = process.env, mode = "verify") {
  const namespace = buildCanonicalCacheNamespace(env);
  const sourceTimeZone = (env.FOOTBALL_SOURCE_TIMEZONE ?? "UTC").trim() || "UTC";
  const fixedDate = env.FOOTBALL_FIXED_DATE_UTC?.trim() || new Date().toISOString().slice(0, 10);

  const specs = [
    { label: "countries", pathname: "/countries", params: {} },
    { label: "leagues", pathname: "/leagues", params: {} },
    { label: "seasons", pathname: "/leagues/seasons", params: {} },
    { label: "timezones", pathname: "/timezone", params: {} },
  ];

  if (mode === "verify") {
    specs.push(
      {
        label: "league-9001-rounds",
        pathname: "/fixtures/rounds",
        params: { league: 9001, season: 2026, dates: "true" },
      },
      {
        label: "league-9001-fixtures",
        pathname: "/fixtures",
        params: {
          league: 9001,
          season: 2026,
          from: shiftIsoDate(fixedDate, -14),
          to: shiftIsoDate(fixedDate, 30),
          timezone: sourceTimeZone,
        },
      },
      {
        label: "fixtures-2026-12-07",
        pathname: "/fixtures",
        params: { date: "2026-12-07", timezone: sourceTimeZone },
      },
      {
        label: "fixtures-2026-12-08",
        pathname: "/fixtures",
        params: { date: "2026-12-08", timezone: sourceTimeZone },
      },
    );
  }

  return specs.map((spec) => ({
    ...spec,
    cacheKey: canonicalCacheKey(spec.pathname, spec.params, namespace),
  }));
}

/**
 * Fail-closed guard required before running catalogue persistence verification
 * or any scoped destructive cleanup against MariaDB/MySQL.
 */
export function assertSafeCatalogueCleanupEnvironment(env = process.env, purpose = "catalogue persistence cleanup") {
  const prev = {};
  const keys = [
    "MARIADB_ISOLATED_DATABASE",
    "MYSQL_HOST",
    "MYSQL_DATABASE",
    "MYSQL_USER",
    "MYSQL_PASSWORD",
    "DATABASE_PROVIDER",
    "SQL_DATABASE_ENGINE",
    "API_FOOTBALL_BASE_URL",
    "API_FOOTBALL_KEY",
    "API_SPORTS_KEY",
  ];
  const restoreNeeded = env !== process.env;
  if (restoreNeeded) {
    for (const k of keys) {
      prev[k] = process.env[k];
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  }

  let target;
  let mockUrl;
  try {
    target = requireIsolatedLocalMariaDb(purpose);
    mockUrl = requireLoopbackMockProvider(purpose);
  } finally {
    if (restoreNeeded) {
      for (const k of keys) {
        if (prev[k] === undefined) delete process.env[k];
        else process.env[k] = prev[k];
      }
    }
  }

  if (!ISOLATED_CATALOGUE_DATABASE_PATTERN.test(target.database)) {
    throw new Error(
      `Refusing ${purpose}: MYSQL_DATABASE must be a dedicated catalogue-verification database `
      + `matching ${ISOLATED_CATALOGUE_DATABASE_PATTERN} (observed "${target.database}")`,
    );
  }

  const primaryDatabase = env.PRIMARY_INTEGRATION_DATABASE?.trim() || null;
  if (primaryDatabase) {
    if (!/^football_scores_test_[a-z0-9_]+$/i.test(primaryDatabase)) {
      throw new Error(`Refusing ${purpose}: PRIMARY_INTEGRATION_DATABASE must match football_scores_test_*`);
    }
    if (primaryDatabase.toLowerCase() === target.database.toLowerCase()) {
      throw new Error(
        `Refusing ${purpose}: catalogue verification database "${target.database}" must be distinct from `
        + `PRIMARY_INTEGRATION_DATABASE "${primaryDatabase}"`,
      );
    }
  }

  if (env.API_FOOTBALL_PROVIDER_MODE?.trim() !== "synthetic-loopback") {
    throw new Error(`Refusing ${purpose}: API_FOOTBALL_PROVIDER_MODE=synthetic-loopback is required`);
  }
  if (env.CI !== "true" && env.CATALOGUE_PERSISTENCE_LOCAL_TEST !== "true") {
    throw new Error(`Refusing ${purpose}: explicit CI=true or CATALOGUE_PERSISTENCE_LOCAL_TEST=true is required`);
  }
  if (env.MARIADB_HOSTED_STAGING_AUTHORISED === "true" || env.CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED === "true") {
    throw new Error(`Refusing ${purpose}: hosted staging or Cloud SQL authorization flags must not be enabled`);
  }
  if (
    env.MYSQL_CONNECTION_MODE?.trim().toLowerCase() === "cloudsql-unix"
    || env.INSTANCE_CONNECTION_NAME?.trim()
    || env.INSTANCE_UNIX_SOCKET?.trim()
    || env.SUPABASE_URL?.trim()
  ) {
    throw new Error(`Refusing ${purpose}: hosted or Cloud SQL connection variables must not be present`);
  }

  const quotaScope = env.FOOTBALL_QUOTA_SCOPE?.trim() ?? "";
  if (!isValidIsolatedCatalogueScope(quotaScope)) {
    throw new Error(
      `Refusing ${purpose}: FOOTBALL_QUOTA_SCOPE must match ${ISOLATED_CATALOGUE_SCOPE_PATTERN}, `
      + `be <= ${MAX_QUOTA_SCOPE_LENGTH} chars, and never reuse a shared/default scope`,
    );
  }

  return {
    ...target,
    primaryDatabase,
    mockUrl,
    quotaScope,
  };
}

/**
 * Verifies the live database connection identity and engine match the safe guard target.
 */
export async function verifyLiveDatabaseIdentity(connection, target) {
  const [[identity]] = await connection.execute(
    "SELECT DATABASE() AS dbName, VERSION() AS serverVersion, CURRENT_USER() AS currentUser",
  );
  if (identity.dbName !== target.database) {
    throw new Error(`Refusing catalogue cleanup: connected database "${identity.dbName}" does not match expected "${target.database}"`);
  }
  const version = String(identity.serverVersion ?? "");
  const isMariaDb = /mariadb/i.test(version);
  if (target.engine === "mariadb" && !isMariaDb) {
    throw new Error(`Refusing catalogue cleanup: expected MariaDB server but observed "${version}"`);
  }
  if (target.engine === "mysql" && (isMariaDb || !/^8\.4\./.test(version))) {
    throw new Error(`Refusing catalogue cleanup: expected MySQL 8.4 server but observed "${version}"`);
  }
  return {
    database: identity.dbName,
    version,
    currentUser: identity.currentUser,
  };
}

/**
 * Captures deterministic before/after state across all application persistence tables
 * including row counts, sorted primary keys, per-key row digests, scope counts,
 * payload integrity, daily quota aggregates, and SHA-256 table digests.
 */
export async function captureDatabaseStateSnapshot(connection) {
  const [cacheRows] = await connection.execute(
    `SELECT cache_key, payload, expires_at, stale_until, updated_at, JSON_VALID(payload) AS payload_valid
     FROM football_provider_cache
     ORDER BY cache_key ASC`,
  );
  const [leaseRows] = await connection.execute(
    `SELECT cache_key, LOWER(HEX(owner_token)) AS owner_hex, acquired_at, lease_expires_at
     FROM football_cache_leases
     ORDER BY cache_key ASC`,
  );
  const [attemptRows] = await connection.execute(
    `SELECT LOWER(HEX(attempt_id)) AS attempt_hex, quota_scope, attempted_at, usage_day, essential,
            reserved_daily_limit, reserved_daily_reserve, reserved_minute_limit, reserved_minute_reserve,
            state, reserved_at, reservation_expires_at, dispatched_at, finalised_at, outcome, http_status
     FROM football_api_attempts
     ORDER BY attempt_hex ASC`,
  );
  const [usageRows] = await connection.execute(
    `SELECT quota_scope, day, outbound_calls, failed_calls, successful_responses,
            http_errors, provider_errors, network_errors, timeouts,
            provider_limit, provider_remaining, provider_minute_limit, provider_minute_remaining,
            last_call_at, quota_observed_at
     FROM football_api_usage_daily
     ORDER BY quota_scope ASC, day ASC`,
  );
  const [lockRows] = await connection.execute(
    `SELECT quota_scope, touched_at
     FROM football_quota_locks
     ORDER BY quota_scope ASC`,
  );
  const [migrationRows] = await connection.execute(
    `SELECT version, checksum_sha256
     FROM schema_migrations
     ORDER BY version ASC`,
  );

  const countByScope = (rows) => {
    const counts = {};
    for (const row of rows) {
      counts[row.quota_scope] = (counts[row.quota_scope] ?? 0) + 1;
    }
    return counts;
  };

  const mapKeyDigests = (rows, keyFn) => {
    const map = {};
    for (const row of rows) {
      map[keyFn(row)] = sha256Hex(stableJson(row));
    }
    return map;
  };

  const cacheKeyDigests = {};
  for (const row of cacheRows) {
    cacheKeyDigests[row.cache_key] = sha256Hex(stableJson([
      row.cache_key,
      row.payload,
      String(row.expires_at),
      String(row.stale_until),
      String(row.updated_at),
    ]));
  }

  return {
    tables: {
      football_provider_cache: {
        rowCount: cacheRows.length,
        keys: cacheRows.map((row) => row.cache_key),
        keyDigests: cacheKeyDigests,
        invalidPayloadCount: cacheRows.filter((row) => Number(row.payload_valid) !== 1).length,
        digest: sha256Hex(stableJson(cacheRows.map((row) => [
          row.cache_key,
          cacheKeyDigests[row.cache_key],
        ]))),
      },
      football_cache_leases: {
        rowCount: leaseRows.length,
        keys: leaseRows.map((row) => row.cache_key),
        keyDigests: mapKeyDigests(leaseRows, (row) => row.cache_key),
        digest: sha256Hex(stableJson(leaseRows)),
      },
      football_api_attempts: {
        rowCount: attemptRows.length,
        keys: attemptRows.map((row) => row.attempt_hex),
        keyDigests: mapKeyDigests(attemptRows, (row) => row.attempt_hex),
        scopeCounts: countByScope(attemptRows),
        digest: sha256Hex(stableJson(attemptRows)),
      },
      football_api_usage_daily: {
        rowCount: usageRows.length,
        keys: usageRows.map((row) => `${row.quota_scope}:${row.day}`),
        keyDigests: mapKeyDigests(usageRows, (row) => `${row.quota_scope}:${row.day}`),
        scopeCounts: countByScope(usageRows),
        aggregates: usageRows.map((row) => ({
          quota_scope: row.quota_scope,
          day: String(row.day),
          outbound_calls: Number(row.outbound_calls),
          successful_responses: Number(row.successful_responses),
          failed_calls: Number(row.failed_calls),
        })),
        digest: sha256Hex(stableJson(usageRows)),
      },
      football_quota_locks: {
        rowCount: lockRows.length,
        keys: lockRows.map((row) => row.quota_scope),
        keyDigests: mapKeyDigests(lockRows, (row) => row.quota_scope),
        scopeCounts: countByScope(lockRows),
        digest: sha256Hex(stableJson(lockRows)),
      },
      schema_migrations: {
        rowCount: migrationRows.length,
        keys: migrationRows.map((row) => row.version),
        keyDigests: mapKeyDigests(migrationRows, (row) => row.version),
        digest: sha256Hex(stableJson(migrationRows)),
      },
    },
  };
}

/**
 * Ensures the dedicated quota scope has zero pre-existing rows before the test starts.
 */
export function assertIsolatedScopeCleanBeforeTest(baseline, quotaScope) {
  for (const tableName of ["football_api_attempts", "football_api_usage_daily", "football_quota_locks"]) {
    const existing = baseline.tables[tableName].scopeCounts[quotaScope] ?? 0;
    assert.equal(
      existing,
      0,
      `Refusing catalogue test: isolated scope "${quotaScope}" already has ${existing} pre-existing row(s) in ${tableName}`,
    );
  }
}

/**
 * Rejects any pre-existing collision (fresh cache row, expired cache row, or active
 * lease row) for any verifier-owned canonical cache key BEFORE dispatching any test
 * request or mutating database state.
 */
export function assertNoOwnedKeyCollisions(baseline, ownedKeys) {
  const existingCacheKeys = new Set(baseline.tables.football_provider_cache.keys);
  const existingLeaseKeys = new Set(baseline.tables.football_cache_leases.keys);
  const cacheCollisions = [];
  const leaseCollisions = [];

  for (const entry of ownedKeys) {
    const key = typeof entry === "string" ? entry : entry.cacheKey;
    const label = typeof entry === "string" ? key.slice(0, 12) : entry.label;
    if (existingCacheKeys.has(key)) {
      cacheCollisions.push({ label, cacheKey: key });
    }
    if (existingLeaseKeys.has(key)) {
      leaseCollisions.push({ label, cacheKey: key });
    }
  }

  if (cacheCollisions.length > 0 || leaseCollisions.length > 0) {
    throw new CatalogueOwnershipCollisionError(
      `Refusing catalogue verification: ${cacheCollisions.length} pre-existing cache key collision(s) `
      + `and ${leaseCollisions.length} pre-existing lease collision(s) detected before dispatch`,
      { cacheCollisions, leaseCollisions },
    );
  }
}

/**
 * Fail-closed quiescence wait for durable attempts in the verifier's exact quota scope.
 * Returns only when pending count reaches zero. Throws CatalogueQuiescenceTimeoutError
 * if RESERVED or DISPATCHED attempts remain when the bounded deadline expires.
 */
export async function waitForIsolatedAttemptsSettled(
  connection,
  quotaScope,
  {
    timeoutMs = 5000,
    pollMs = 50,
    clock = () => Date.now(),
    sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {},
) {
  if (!isValidIsolatedCatalogueScope(quotaScope)) {
    throw new Error(`Refusing quiescence poll with non-isolated quota scope "${quotaScope}"`);
  }
  const startedAt = clock();
  const deadline = startedAt + timeoutMs;
  let polls = 0;
  let lastStateCounts = { RESERVED: 0, DISPATCHED: 0 };
  let lastPendingCount = 0;

  while (true) {
    polls += 1;
    const [rows] = await connection.execute(
      `SELECT state, COUNT(*) AS amount
       FROM football_api_attempts
       WHERE quota_scope = ? AND state IN ('RESERVED', 'DISPATCHED')
       GROUP BY state`,
      [quotaScope],
    );

    const stateCounts = { RESERVED: 0, DISPATCHED: 0 };
    let pendingCount = 0;
    for (const row of rows) {
      const amount = Number(row.amount ?? 0);
      if (row.state === "RESERVED" || row.state === "DISPATCHED") {
        stateCounts[row.state] = amount;
      }
      pendingCount += amount;
    }

    lastStateCounts = stateCounts;
    lastPendingCount = pendingCount;

    if (pendingCount === 0) {
      return {
        settled: true,
        pendingCount: 0,
        stateCounts,
        polls,
        elapsedMs: Math.max(0, clock() - startedAt),
      };
    }

    const remainingMs = deadline - clock();
    if (remainingMs <= 0) {
      throw new CatalogueQuiescenceTimeoutError({
        quotaScope,
        pendingCount: lastPendingCount,
        stateCounts: lastStateCounts,
        elapsedMs: Math.max(0, clock() - startedAt),
        timeoutMs,
      });
    }

    await sleep(Math.min(pollMs, remainingMs));
  }
}

/**
 * Transactionally deletes ONLY explicitly verifier-owned cache/lease keys and ONLY
 * quota records belonging to the validated isolated quotaScope, in foreign-key-safe order.
 * Never infers ownership from a global snapshot diff and never deletes unrelated records.
 * Never executes unrestricted DELETE, TRUNCATE, or DROP statements.
 */
export async function cleanupIsolatedCatalogueArtifacts(connection, { ownedCacheKeys, quotaScope }) {
  if (!isValidIsolatedCatalogueScope(quotaScope)) {
    throw new Error(`Refusing cleanup with non-isolated quota scope "${quotaScope}"`);
  }
  const normalizedOwnedKeys = [...new Set(
    (ownedCacheKeys ?? []).map((entry) => (typeof entry === "string" ? entry : entry.cacheKey)),
  )];
  if (normalizedOwnedKeys.length === 0) {
    throw new Error("Refusing cleanup: explicit non-empty ownedCacheKeys list is required");
  }
  for (const key of normalizedOwnedKeys) {
    if (!SHA256_HEX_PATTERN.test(key)) {
      throw new Error(`Refusing cleanup: owned cache key "${key}" is not a valid canonical SHA-256 hex digest`);
    }
  }

  const deleted = {
    football_cache_leases: 0,
    football_provider_cache: 0,
    football_api_attempts: 0,
    football_api_usage_daily: 0,
    football_quota_locks: 0,
  };

  await connection.beginTransaction();
  try {
    // 1. Delete ONLY explicitly owned cache lease keys
    for (const key of normalizedOwnedKeys) {
      const [res] = await connection.execute("DELETE FROM football_cache_leases WHERE cache_key = ?", [key]);
      deleted.football_cache_leases += Number(res.affectedRows ?? 0);
    }

    // 2. Delete ONLY explicitly owned cache keys
    for (const key of normalizedOwnedKeys) {
      const [res] = await connection.execute("DELETE FROM football_provider_cache WHERE cache_key = ?", [key]);
      deleted.football_provider_cache += Number(res.affectedRows ?? 0);
    }

    // 3. Delete quota-scoped child/detail attempts first, then daily aggregates, then quota lock
    const [attemptsRes] = await connection.execute(
      "DELETE FROM football_api_attempts WHERE quota_scope = ?",
      [quotaScope],
    );
    deleted.football_api_attempts = Number(attemptsRes.affectedRows ?? 0);

    const [usageRes] = await connection.execute(
      "DELETE FROM football_api_usage_daily WHERE quota_scope = ?",
      [quotaScope],
    );
    deleted.football_api_usage_daily = Number(usageRes.affectedRows ?? 0);

    const [locksRes] = await connection.execute(
      "DELETE FROM football_quota_locks WHERE quota_scope = ?",
      [quotaScope],
    );
    deleted.football_quota_locks = Number(locksRes.affectedRows ?? 0);

    await connection.commit();
    return {
      deleted,
      ownedKeysTargeted: normalizedOwnedKeys.length,
    };
  } catch (error) {
    try {
      await connection.rollback();
    } catch {
      // Preserve primary cleanup failure
    }
    throw error;
  }
}

/**
 * Verifies post-cleanup restoration guarantees:
 * 1. Zero explicitly owned cache/lease keys remain.
 * 2. Zero isolated quotaScope rows remain in attempts/usage/locks.
 * 3. Every pre-existing row from baseline is preserved byte-for-byte (payload, expiry,
 *    stale_until, updated_at, lease owner, and pre-existing quota aggregates).
 * 4. Any unexpected concurrent unrelated rows that appeared after baseline capture are
 *    preserved untouched AND reported via CatalogueIsolationViolationError.
 */
export function assertDatabaseStateRestored(baseline, after, { quotaScope, ownedCacheKeys = [] }) {
  const ownedKeySet = new Set(
    ownedCacheKeys.map((entry) => (typeof entry === "string" ? entry : entry.cacheKey)),
  );

  for (const key of ownedKeySet) {
    assert.equal(
      after.tables.football_provider_cache.keys.includes(key),
      false,
      `Leftover owned cache key "${key}" remains in football_provider_cache`,
    );
    assert.equal(
      after.tables.football_cache_leases.keys.includes(key),
      false,
      `Leftover owned lease key "${key}" remains in football_cache_leases`,
    );
  }

  for (const tableName of ["football_api_attempts", "football_api_usage_daily", "football_quota_locks"]) {
    assert.equal(
      after.tables[tableName].scopeCounts[quotaScope] ?? 0,
      0,
      `Leftover records detected in ${tableName} for isolated scope "${quotaScope}"`,
    );
  }

  // Verify every pre-existing baseline row is preserved byte-for-byte
  for (const tableName of Object.keys(baseline.tables)) {
    const beforeDigests = baseline.tables[tableName].keyDigests;
    const afterDigests = after.tables[tableName].keyDigests;
    for (const [pk, expectedDigest] of Object.entries(beforeDigests)) {
      assert.ok(
        Object.prototype.hasOwnProperty.call(afterDigests, pk),
        `Pre-existing row "${pk}" in ${tableName} was unexpectedly removed`,
      );
      assert.equal(
        afterDigests[pk],
        expectedDigest,
        `Pre-existing row "${pk}" in ${tableName} was mutated during catalogue verification`,
      );
    }
  }

  // Detect any unexpected concurrent rows added after baseline (left intact by explicit-key cleanup)
  const unexpectedAdded = {};
  for (const tableName of Object.keys(baseline.tables)) {
    const baselineKeySet = new Set(baseline.tables[tableName].keys);
    const added = after.tables[tableName].keys.filter((pk) => !baselineKeySet.has(pk));
    if (added.length > 0) {
      unexpectedAdded[tableName] = added;
    }
  }
  if (Object.keys(unexpectedAdded).length > 0) {
    throw new CatalogueIsolationViolationError(
      `Unexpected concurrent unrelated rows detected after cleanup (preserved untouched): ${JSON.stringify(unexpectedAdded)}`,
      { unexpectedAdded },
    );
  }

  // Final full-table digest & payload integrity check
  for (const tableName of Object.keys(baseline.tables)) {
    assert.equal(after.tables[tableName].rowCount, baseline.tables[tableName].rowCount, `Row count mismatch in ${tableName}`);
    assert.equal(after.tables[tableName].digest, baseline.tables[tableName].digest, `Table digest mismatch in ${tableName}`);
  }
  assert.equal(
    after.tables.football_provider_cache.invalidPayloadCount,
    baseline.tables.football_provider_cache.invalidPayloadCount,
    "Invalid JSON payload count changed after cleanup",
  );
  assert.deepEqual(
    after.tables.football_api_usage_daily.aggregates,
    baseline.tables.football_api_usage_daily.aggregates,
    "Pre-existing daily usage aggregate values changed after cleanup",
  );
}

/**
 * Verifies that the separate primary G5 integration database (e.g. football_scores_test_ci)
 * remained 100% unchanged across catalogue verification.
 */
export function assertPrimaryDatabaseUnchanged(beforePrimary, afterPrimary, primaryDatabaseName) {
  for (const tableName of Object.keys(beforePrimary.tables)) {
    assert.equal(
      afterPrimary.tables[tableName].rowCount,
      beforePrimary.tables[tableName].rowCount,
      `Primary integration database "${primaryDatabaseName}" row count changed in ${tableName}`,
    );
    assert.deepEqual(
      afterPrimary.tables[tableName].keys,
      beforePrimary.tables[tableName].keys,
      `Primary integration database "${primaryDatabaseName}" keys changed in ${tableName}`,
    );
    assert.equal(
      afterPrimary.tables[tableName].digest,
      beforePrimary.tables[tableName].digest,
      `Primary integration database "${primaryDatabaseName}" digest changed in ${tableName}`,
    );
  }
}

export function summarizeSnapshotForReport(snapshot, quotaScope) {
  return {
    tableRowCounts: Object.fromEntries(
      Object.entries(snapshot.tables).map(([name, info]) => [name, info.rowCount]),
    ),
    tableDigests: Object.fromEntries(
      Object.entries(snapshot.tables).map(([name, info]) => [name, info.digest]),
    ),
    isolatedScopeCounts: {
      football_api_attempts: snapshot.tables.football_api_attempts.scopeCounts[quotaScope] ?? 0,
      football_api_usage_daily: snapshot.tables.football_api_usage_daily.scopeCounts[quotaScope] ?? 0,
      football_quota_locks: snapshot.tables.football_quota_locks.scopeCounts[quotaScope] ?? 0,
    },
    preexistingDailyAggregates: snapshot.tables.football_api_usage_daily.aggregates,
    invalidCachePayloads: snapshot.tables.football_provider_cache.invalidPayloadCount,
  };
}

/**
 * Strictly validates machine-readable JSON emitted by scripts/verify-catalogue-persistence.mjs.
 * Rejects empty output, npm lifecycle banners, stderr contamination, malformed JSON,
 * missing cleanup/quiescence proofs, or mismatched before/after table digests.
 */
export function validateCataloguePersistenceReportJson(rawText, expectedMode) {
  if (expectedMode !== "verify" && expectedMode !== "inject-failure") {
    throw new Error(`Unsupported expected catalogue report mode "${expectedMode}"`);
  }
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    throw new Error(`Catalogue persistence report (${expectedMode}) is empty`);
  }
  const trimmed = rawText.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    throw new Error(
      `Catalogue persistence report (${expectedMode}) is not clean JSON (possible banner or stderr contamination)`,
    );
  }
  let parsed;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err) {
    throw new Error(`Catalogue persistence report (${expectedMode}) failed strict JSON.parse: ${err.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error(`Catalogue persistence report (${expectedMode}) must be a JSON object`);
  }
  assert.equal(parsed.ok, true, "Catalogue report ok must be true");
  assert.equal(parsed.mode, expectedMode, `Catalogue report mode must equal "${expectedMode}"`);
  assert.equal(
    isValidIsolatedCatalogueScope(parsed.quotaScope),
    true,
    `Catalogue report quotaScope "${parsed.quotaScope}" is not a valid isolated catalogue scope`,
  );
  assert.equal(
    ISOLATED_CATALOGUE_DATABASE_PATTERN.test(String(parsed.catalogueDatabase ?? "")),
    true,
    `Catalogue report catalogueDatabase "${parsed.catalogueDatabase}" is not a dedicated catalogue database`,
  );
  assert.equal(parsed.cleanupExecuted, true, "Catalogue report must prove cleanupExecuted=true");
  assert.equal(
    parsed.primaryDatabaseVerifiedUnchanged,
    true,
    "Catalogue report must prove primaryDatabaseVerifiedUnchanged=true",
  );
  assert.equal(parsed.quiescence?.settled, true, "Catalogue report must prove quiescence.settled=true");
  assert.equal(parsed.quiescence?.pendingCount, 0, "Catalogue report must prove quiescence.pendingCount=0");
  assert.ok(parsed.before?.tableDigests && parsed.after?.tableDigests, "Catalogue report must include before/after tableDigests");
  assert.deepEqual(
    parsed.after.tableDigests,
    parsed.before.tableDigests,
    "Catalogue report before/after tableDigests must match identically",
  );
  if (expectedMode === "verify") {
    assert.equal(parsed.injectedFailureObserved, false, "Verify mode must not report injectedFailureObserved=true");
    assert.ok(
      Number(parsed.ownedKeysVerified) >= 8,
      `Verify mode must confirm >= 8 owned cache keys (observed ${parsed.ownedKeysVerified})`,
    );
  } else {
    assert.equal(
      parsed.injectedFailureObserved,
      true,
      "Inject-failure mode must prove injectedFailureObserved=true",
    );
  }
  return parsed;
}
