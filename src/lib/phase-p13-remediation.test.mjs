import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  appendTimezoneQuery,
  dateInTimeZone,
  decodeTimezoneCookie,
  formatKickoffInTimeZone,
  resolveViewerTimeZone,
} from "./football-timezone.ts";
import {
  CATALOGUE_COUNTRY_MAX_LENGTH,
  CATALOGUE_SEARCH_MAX_LENGTH,
  parseCatalogueQueryParams,
} from "./football-catalogue.ts";
import {
  assertDatabaseStateRestored,
  assertIsolatedScopeCleanBeforeTest,
  assertSafeCatalogueCleanupEnvironment,
  captureDatabaseStateSnapshot,
  CatalogueInjectedVerificationError,
  cleanupIsolatedCatalogueArtifacts,
  verifyLiveDatabaseIdentity,
} from "../../scripts/lib/catalogue-persistence-cleanup.mjs";
import {
  APPROVED_TEST_PROFILES,
  buildProfileEnvironment,
  describeProfileForLog,
  parseTapSummary,
} from "../../scripts/lib/test-profiles.mjs";
import { runAllProfiles } from "../../scripts/run-profile-tests.mjs";

/**
 * In-memory SQL double implementing the exact SQL statements executed by
 * scripts/lib/catalogue-persistence-cleanup.mjs (transactions, identity check,
 * snapshots, FK-safe scoped deletions, and rollback on failure).
 */
function createCleanupSqlConnectionDouble(engine = "mariadb", database = "football_scores_test_ci") {
  const tables = {
    football_provider_cache: new Map(),
    football_cache_leases: new Map(),
    football_api_attempts: new Map(),
    football_api_usage_daily: new Map(),
    football_quota_locks: new Map(),
    schema_migrations: new Map([
      ["001_schema_migrations.sql", { version: "001_schema_migrations.sql", checksum_sha256: "abc1" }],
      ["002_cache_and_quota.sql", { version: "002_cache_and_quota.sql", checksum_sha256: "abc2" }],
    ]),
  };
  let txSnapshot = null;
  const sqlLog = [];

  const cloneState = () => Object.fromEntries(
    Object.entries(tables).map(([k, map]) => [k, new Map([...map.entries()].map(([pk, row]) => [pk, { ...row }]))]),
  );

  const restoreState = (snap) => {
    for (const [k, map] of Object.entries(snap)) {
      tables[k] = map;
    }
  };

  return {
    tables,
    sqlLog,
    async beginTransaction() {
      sqlLog.push("BEGIN");
      txSnapshot = cloneState();
    },
    async commit() {
      sqlLog.push("COMMIT");
      txSnapshot = null;
    },
    async rollback() {
      sqlLog.push("ROLLBACK");
      if (txSnapshot) restoreState(txSnapshot);
      txSnapshot = null;
    },
    async execute(sql, params = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      sqlLog.push(normalized);

      if (normalized.startsWith("SELECT DATABASE() AS dbName")) {
        return [[{
          dbName: database,
          serverVersion: engine === "mariadb" ? "11.8.9-MariaDB-ubu2404" : "8.4.7",
          currentUser: "football_runtime@127.0.0.1",
        }]];
      }
      if (normalized.startsWith("SELECT cache_key, payload, expires_at")) {
        const rows = [...tables.football_provider_cache.values()]
          .sort((a, b) => a.cache_key.localeCompare(b.cache_key))
          .map((row) => ({ ...row, payload_valid: 1 }));
        return [rows];
      }
      if (normalized.startsWith("SELECT cache_key, LOWER(HEX(owner_token))")) {
        const rows = [...tables.football_cache_leases.values()]
          .sort((a, b) => a.cache_key.localeCompare(b.cache_key));
        return [rows];
      }
      if (normalized.startsWith("SELECT LOWER(HEX(attempt_id))")) {
        const rows = [...tables.football_api_attempts.values()]
          .sort((a, b) => a.attempt_hex.localeCompare(b.attempt_hex));
        return [rows];
      }
      if (normalized.startsWith("SELECT quota_scope, day, outbound_calls")) {
        const rows = [...tables.football_api_usage_daily.values()]
          .sort((a, b) => `${a.quota_scope}:${a.day}`.localeCompare(`${b.quota_scope}:${b.day}`));
        return [rows];
      }
      if (normalized.startsWith("SELECT quota_scope, touched_at FROM football_quota_locks")) {
        const rows = [...tables.football_quota_locks.values()]
          .sort((a, b) => a.quota_scope.localeCompare(b.quota_scope));
        return [rows];
      }
      if (normalized.startsWith("SELECT version, checksum_sha256 FROM schema_migrations")) {
        const rows = [...tables.schema_migrations.values()]
          .sort((a, b) => a.version.localeCompare(b.version));
        return [rows];
      }
      if (normalized === "SELECT cache_key FROM football_cache_leases") {
        return [[...tables.football_cache_leases.values()].map((r) => ({ cache_key: r.cache_key }))];
      }
      if (normalized === "SELECT cache_key FROM football_provider_cache") {
        return [[...tables.football_provider_cache.values()].map((r) => ({ cache_key: r.cache_key }))];
      }
      if (normalized === "DELETE FROM football_cache_leases WHERE cache_key = ?") {
        const existed = tables.football_cache_leases.delete(params[0]);
        return [{ affectedRows: existed ? 1 : 0 }];
      }
      if (normalized === "DELETE FROM football_provider_cache WHERE cache_key = ?") {
        const existed = tables.football_provider_cache.delete(params[0]);
        return [{ affectedRows: existed ? 1 : 0 }];
      }
      if (normalized === "DELETE FROM football_api_attempts WHERE quota_scope = ?") {
        let count = 0;
        for (const [k, row] of [...tables.football_api_attempts.entries()]) {
          if (row.quota_scope === params[0]) {
            tables.football_api_attempts.delete(k);
            count += 1;
          }
        }
        return [{ affectedRows: count }];
      }
      if (normalized === "DELETE FROM football_api_usage_daily WHERE quota_scope = ?") {
        let count = 0;
        for (const [k, row] of [...tables.football_api_usage_daily.entries()]) {
          if (row.quota_scope === params[0]) {
            tables.football_api_usage_daily.delete(k);
            count += 1;
          }
        }
        return [{ affectedRows: count }];
      }
      if (normalized === "DELETE FROM football_quota_locks WHERE quota_scope = ?") {
        const existed = tables.football_quota_locks.delete(params[0]);
        return [{ affectedRows: existed ? 1 : 0 }];
      }
      throw new Error(`Unexpected SQL in test double: ${normalized}`);
    },
  };
}

test("P1.3-A match detail and competition views propagate explicit timezone, respect precedence, and protect SEO", () => {
  // 1. Precedence: valid explicit query > valid cookie > fallback UTC; invalid query NEVER overrides valid cookie
  assert.deepEqual(
    resolveViewerTimeZone({ queryTz: "Asia/Tokyo", cookieTz: "Africa/Johannesburg" }),
    { timeZone: "Asia/Tokyo", source: "query", invalidQueryTz: null },
  );
  assert.deepEqual(
    resolveViewerTimeZone({ queryTz: "Mars/Olympus", cookieTz: "Africa/Johannesburg" }),
    { timeZone: "Africa/Johannesburg", source: "cookie", invalidQueryTz: "Mars/Olympus" },
  );
  assert.deepEqual(
    resolveViewerTimeZone({ queryTz: undefined, cookieTz: "Invalid/Zone" }),
    { timeZone: "UTC", source: "fallback", invalidQueryTz: null },
  );
  assert.equal(decodeTimezoneCookie("Africa%2FJohannesburg"), "Africa/Johannesburg");
  assert.equal(decodeTimezoneCookie("%E0%A4%A"), "%E0%A4%A");

  // 2. Timezone query preservation helper keeps existing query & hash and ignores invalid zones
  assert.equal(
    appendTimezoneQuery("/matches/a-vs-b-910012", "Africa/Johannesburg"),
    "/matches/a-vs-b-910012?tz=Africa%2FJohannesburg",
  );
  assert.equal(
    appendTimezoneQuery("/leagues/cup-9001?season=2025#fixtures", "America/New_York"),
    "/leagues/cup-9001?season=2025&tz=America%2FNew_York#fixtures",
  );
  assert.equal(appendTimezoneQuery("/matches/a-vs-b-910012", "Mars/Olympus"), "/matches/a-vs-b-910012");
  assert.equal(appendTimezoneQuery("/matches/a-vs-b-910012", undefined), "/matches/a-vs-b-910012");

  // 3. Midnight-boundary kickoff (2026-12-08T22:45:00+00:00) converts identically across homepage and match detail
  const midnightIso = "2026-12-08T22:45:00+00:00";
  assert.equal(dateInTimeZone(midnightIso, "Africa/Johannesburg"), "2026-12-09");
  assert.equal(formatKickoffInTimeZone(midnightIso, "Africa/Johannesburg"), "00:45");
  assert.equal(dateInTimeZone(midnightIso, "UTC"), "2026-12-08");
  assert.equal(formatKickoffInTimeZone(midnightIso, "UTC"), "22:45");
  assert.equal(dateInTimeZone(midnightIso, "America/New_York"), "2026-12-08");
  assert.equal(formatKickoffInTimeZone(midnightIso, "America/New_York"), "17:45");
  assert.equal(dateInTimeZone(midnightIso, "Asia/Tokyo"), "2026-12-09");
  assert.equal(formatKickoffInTimeZone(midnightIso, "Asia/Tokyo"), "07:45");

  // 4. Static contract check: zero bare <LocalDateTime> or <LocalTimezoneLabel> without explicitTimeZone in match detail views
  const matchPageSrc = readFileSync("src/app/matches/[slug]/page.tsx", "utf8");
  const matchCentreSrc = readFileSync("src/components/MatchCentreDetails.tsx", "utf8");
  assert.match(matchPageSrc, /activeTimeZone=\{activeTimeZone\}/);
  const combinedMatchSrc = `${matchPageSrc}\n${matchCentreSrc}`;
  const dateTimeTags = combinedMatchSrc.match(/<LocalDateTime\b[^>]*>/g) ?? [];
  assert.ok(dateTimeTags.length >= 4, "Match detail views must render >= 4 LocalDateTime instances (date, kickoff, periods, updated, H2H)");
  for (const tag of dateTimeTags) {
    assert.match(tag, /explicitTimeZone=\{activeTimeZone\}/, `Missing explicitTimeZone on ${tag}`);
  }
  const tzLabelTags = combinedMatchSrc.match(/<LocalTimezoneLabel\b[^>]*>/g) ?? [];
  assert.equal(tzLabelTags.length, 1);
  assert.match(tzLabelTags[0], /explicitTimeZone=\{activeTimeZone\}/);
  assert.match(matchPageSrc, /noindex:\s*Boolean\(query\.tz\?\.trim\(\)\s*\|\|\s*query\.tab\?\.trim\(\)\)/);
  assert.match(matchPageSrc, /canonicalPath:\s*`\/matches\/\$\{slug\}`/);

  const leaguePageSrc = readFileSync("src/app/leagues/[league]/page.tsx", "utf8");
  assert.match(leaguePageSrc, /timeZone=\{activeTimeZone\}/);
  assert.match(leaguePageSrc, /explicitTz=\{explicitQueryTz\}/);
  assert.match(leaguePageSrc, /extractAvailableFixtureDates\(fixtures,\s*activeTimeZone\)/);
  assert.match(leaguePageSrc, /noindex:\s*Boolean\(query\.season \|\| query\.tz\?\.trim\(\)\)/);

  const matchListSrc = readFileSync("src/components/MatchList.tsx", "utf8");
  assert.match(matchListSrc, /appendTimezoneQuery\(matchUrl\(/);
});

test("P1.3-B catalogue persistence cleanup guards fail closed and transactional cleanup restores all tables after success and injected failure", async () => {
  const validEnv = {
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
    FOOTBALL_QUOTA_SCOPE: "mariadb-m3-catalogue-persistence-ci-mariadb-42",
  };

  const guard = assertSafeCatalogueCleanupEnvironment(validEnv);
  assert.equal(guard.database, "football_scores_test_catalogue_ci");
  assert.equal(guard.quotaScope, "mariadb-m3-catalogue-persistence-ci-mariadb-42");

  // Safety guard fail-closed matrix
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, MARIADB_ISOLATED_DATABASE: "false" }), /MARIADB_ISOLATED_DATABASE/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, MYSQL_HOST: "prod.db.example.com" }), /MYSQL_HOST/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, MYSQL_DATABASE: "football_scores_prod" }), /football_scores_test_/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, MYSQL_DATABASE: "football_scores_test_ci" }), /football_scores_test_catalogue_/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, API_FOOTBALL_PROVIDER_MODE: "synthetic-https" }), /synthetic-loopback/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, CI: undefined }), /CI=true/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, MARIADB_HOSTED_STAGING_AUTHORISED: "true" }), /hosted staging/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED: "true" }), /Cloud SQL/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, MYSQL_CONNECTION_MODE: "cloudsql-unix" }), /Cloud SQL/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, SUPABASE_URL: "https://example.supabase.co" }), /hosted or Cloud SQL/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, FOOTBALL_QUOTA_SCOPE: "mariadb-m3-ci" }), /FOOTBALL_QUOTA_SCOPE/);
  assert.throws(() => assertSafeCatalogueCleanupEnvironment({ ...validEnv, FOOTBALL_QUOTA_SCOPE: "api-football-default" }), /FOOTBALL_QUOTA_SCOPE/);

  // Seed pre-existing rows inside the dedicated catalogue database
  const conn = createCleanupSqlConnectionDouble("mariadb", "football_scores_test_catalogue_ci");
  const identity = await verifyLiveDatabaseIdentity(conn, guard);
  assert.equal(identity.database, "football_scores_test_catalogue_ci");

  conn.tables.football_provider_cache.set("preexisting-fixture-key", {
    cache_key: "preexisting-fixture-key",
    payload: JSON.stringify([{ id: 990001 }]),
    expires_at: "2026-12-09 12:00:00.000000",
    stale_until: "2026-12-09 13:00:00.000000",
    updated_at: "2026-12-09 11:00:00.000000",
  });
  conn.tables.football_api_attempts.set("aa11", {
    attempt_hex: "aa11",
    quota_scope: "mariadb-m3-ci",
    attempted_at: "2026-12-09 11:00:00.000000",
    usage_day: "2026-12-09",
    essential: 1,
    reserved_daily_limit: 100,
    reserved_daily_reserve: 0,
    reserved_minute_limit: 100,
    reserved_minute_reserve: 0,
    state: "FINALISED",
    reserved_at: "2026-12-09 11:00:00.000000",
    reservation_expires_at: "2026-12-09 11:01:00.000000",
    dispatched_at: "2026-12-09 11:00:00.100000",
    finalised_at: "2026-12-09 11:00:00.200000",
    outcome: "success",
    http_status: 200,
  });
  conn.tables.football_api_usage_daily.set("mariadb-m3-ci:2026-12-09", {
    quota_scope: "mariadb-m3-ci",
    day: "2026-12-09",
    outbound_calls: 1,
    failed_calls: 0,
    successful_responses: 1,
    http_errors: 0,
    provider_errors: 0,
    network_errors: 0,
    timeouts: 0,
    provider_limit: 100,
    provider_remaining: 99,
    provider_minute_limit: 100,
    provider_minute_remaining: 99,
    last_call_at: "2026-12-09 11:00:00.200000",
    quota_observed_at: "2026-12-09 11:00:00.200000",
  });
  conn.tables.football_quota_locks.set("mariadb-m3-ci", {
    quota_scope: "mariadb-m3-ci",
    touched_at: "2026-12-09 11:00:00.000000",
  });

  const baseline = await captureDatabaseStateSnapshot(conn);
  assertIsolatedScopeCleanBeforeTest(baseline, guard.quotaScope);

  // Simulate durable writes created by isolated catalogue test across all 5 mutable tables, followed by injected failure
  const ownedCountriesKey = "a".repeat(64);
  const ownedCacheKeys = [{ label: "countries", cacheKey: ownedCountriesKey }];
  const seedIsolatedTestRecords = () => {
    conn.tables.football_cache_leases.set(ownedCountriesKey, {
      cache_key: ownedCountriesKey,
      owner_hex: "00112233445566778899aabbccddeeff",
      acquired_at: "2026-12-09 11:05:00.000000",
      lease_expires_at: "2026-12-09 11:05:30.000000",
    });
    conn.tables.football_provider_cache.set(ownedCountriesKey, {
      cache_key: ownedCountriesKey,
      payload: JSON.stringify([{ name: "South Africa" }]),
      expires_at: "2026-12-16 11:05:00.000000",
      stale_until: "2027-01-08 11:05:00.000000",
      updated_at: "2026-12-09 11:05:00.000000",
    });
    conn.tables.football_api_attempts.set("bb22", {
      attempt_hex: "bb22",
      quota_scope: guard.quotaScope,
      attempted_at: "2026-12-09 11:05:00.000000",
      usage_day: "2026-12-09",
      essential: 0,
      reserved_daily_limit: 100,
      reserved_daily_reserve: 0,
      reserved_minute_limit: 100,
      reserved_minute_reserve: 0,
      state: "FINALISED",
      reserved_at: "2026-12-09 11:05:00.000000",
      reservation_expires_at: "2026-12-09 11:06:00.000000",
      dispatched_at: "2026-12-09 11:05:00.050000",
      finalised_at: "2026-12-09 11:05:00.100000",
      outcome: "success",
      http_status: 200,
    });
    conn.tables.football_api_usage_daily.set(`${guard.quotaScope}:2026-12-09`, {
      quota_scope: guard.quotaScope,
      day: "2026-12-09",
      outbound_calls: 1,
      failed_calls: 0,
      successful_responses: 1,
      http_errors: 0,
      provider_errors: 0,
      network_errors: 0,
      timeouts: 0,
      provider_limit: 100,
      provider_remaining: 99,
      provider_minute_limit: 100,
      provider_minute_remaining: 99,
      last_call_at: "2026-12-09 11:05:00.100000",
      quota_observed_at: "2026-12-09 11:05:00.100000",
    });
    conn.tables.football_quota_locks.set(guard.quotaScope, {
      quota_scope: guard.quotaScope,
      touched_at: "2026-12-09 11:05:00.000000",
    });
  };

  let caughtInjected = false;
  try {
    seedIsolatedTestRecords();
    throw new CatalogueInjectedVerificationError();
  } catch (err) {
    assert.ok(err instanceof CatalogueInjectedVerificationError);
    caughtInjected = true;
  } finally {
    const result = await cleanupIsolatedCatalogueArtifacts(conn, { ownedCacheKeys, quotaScope: guard.quotaScope });
    assert.deepEqual(result.deleted, {
      football_cache_leases: 1,
      football_provider_cache: 1,
      football_api_attempts: 1,
      football_api_usage_daily: 1,
      football_quota_locks: 1,
    });
  }
  assert.equal(caughtInjected, true);

  // Confirm FK-safe transactional deletion order and zero unrestricted DELETE/TRUNCATE/DROP statements
  const deletes = conn.sqlLog.filter((stmt) => stmt.startsWith("DELETE "));
  assert.equal(deletes.length, 5);
  assert.ok(deletes.every((stmt) => stmt.includes(" WHERE ")), "Cleanup must never execute unrestricted DELETE");
  assert.equal(deletes[0], "DELETE FROM football_cache_leases WHERE cache_key = ?");
  assert.equal(deletes[1], "DELETE FROM football_provider_cache WHERE cache_key = ?");
  assert.equal(deletes[2], "DELETE FROM football_api_attempts WHERE quota_scope = ?");
  assert.equal(deletes[3], "DELETE FROM football_api_usage_daily WHERE quota_scope = ?");
  assert.equal(deletes[4], "DELETE FROM football_quota_locks WHERE quota_scope = ?");
  assert.ok(conn.sqlLog.includes("BEGIN") && conn.sqlLog.includes("COMMIT"));

  const afterCleanup = await captureDatabaseStateSnapshot(conn);
  assertDatabaseStateRestored(baseline, afterCleanup, { quotaScope: guard.quotaScope, ownedCacheKeys });

  // Prove digest check catches in-place mutation of pre-existing rows even when row counts stay identical
  conn.tables.football_api_usage_daily.get("mariadb-m3-ci:2026-12-09").outbound_calls = 99;
  const mutated = await captureDatabaseStateSnapshot(conn);
  assert.throws(() => assertDatabaseStateRestored(baseline, mutated, { quotaScope: guard.quotaScope, ownedCacheKeys }), /mutated|digest mismatch|aggregate/);

  // Confirm MariaDB and MySQL workflows use the shared sequential lifecycle runner.
  for (const wfPath of [".github/workflows/mariadb-integration.yml", ".github/workflows/mysql84-integration.yml"]) {
    const wf = readFileSync(wfPath, "utf8");
    assert.match(wf, /node scripts\/run-catalogue-verification-lifecycle\.mjs/);
    assert.match(wf, /PRIMARY_INTEGRATION_DATABASE=football_scores_test_ci/);
    assert.match(wf, /mariadb-m3-catalogue-persistence-ci-/);
  }
});

test("P1.3-P2 five-profile runner strips unsafe inherited environment variables and detects failures", () => {
  assert.deepEqual(
    APPROVED_TEST_PROFILES.map((p) => p.name),
    ["clean", "mariadb-tcp-ci", "cloudsql-mysql-unix", "hostinger-staging", "supabase-google-synthetic"],
  );

  // Hostile inherited environment containing real provider, DB, cloud, and secret variables
  const hostileEnv = {
    PATH: "/usr/bin",
    API_FOOTBALL_KEY: "real-production-secret-key-0123456789abcdef",
    API_SPORTS_KEY: "real-production-secret-key-0123456789abcdef",
    API_FOOTBALL_BASE_URL: "https://v3.football.api-sports.io",
    MYSQL_HOST: "prod-sql.internal.example",
    MYSQL_PASSWORD: "super-secret-prod-password",
    SUPABASE_SERVICE_ROLE_KEY: "real-supabase-jwt-secret",
    GOOGLE_APPLICATION_CREDENTIALS: "/var/secrets/gcp-prod.json",
    CRON_SECRET: "real-cron-secret",
    ALLOW_SEARCH_INDEXING: "true",
    SITE_URL: "https://prod.example.com",
    FOOTBALL_DAILY_REQUEST_LIMIT: "99999",
  };

  for (const profile of APPROVED_TEST_PROFILES) {
    const built = buildProfileEnvironment(profile, hostileEnv);
    assert.equal(built.PATH, "/usr/bin");
    assert.notEqual(built.API_FOOTBALL_KEY, hostileEnv.API_FOOTBALL_KEY);
    assert.equal(built.API_SPORTS_KEY, undefined);
    assert.equal(built.API_FOOTBALL_BASE_URL, undefined);
    assert.notEqual(built.MYSQL_HOST, hostileEnv.MYSQL_HOST);
    assert.equal(built.MYSQL_PASSWORD, undefined);
    assert.notEqual(built.SUPABASE_SERVICE_ROLE_KEY, hostileEnv.SUPABASE_SERVICE_ROLE_KEY);
    assert.equal(built.GOOGLE_APPLICATION_CREDENTIALS, undefined);
    assert.equal(built.CRON_SECRET, undefined);
    assert.equal(built.ALLOW_SEARCH_INDEXING, undefined);
    assert.equal(built.SITE_URL, undefined);
    assert.equal(built.FOOTBALL_DAILY_REQUEST_LIMIT, undefined);

    // Log description includes variable names only, never credential/endpoint/secret values
    const logDesc = describeProfileForLog(profile);
    const serialized = JSON.stringify(logDesc);
    for (const [k, val] of Object.entries(profile.env)) {
      if (/(KEY|SECRET|PASSWORD|TOKEN|SOCKET|URL|SCOPE|HOST|PROJECT)/.test(k)) {
        assert.equal(serialized.includes(val), false, `Profile log description must not expose ${k} value "${val}"`);
      }
    }
  }

  assert.deepEqual(
    parseTapSummary("1..125\n# tests 125\n# pass 125\n# fail 0\n"),
    { tests: 125, pass: 125, fail: 0, cancelled: 0, skipped: 0 },
  );
  assert.deepEqual(
    parseTapSummary("1..125\n# tests 125\n# pass 124\n# fail 1\n"),
    { tests: 125, pass: 124, fail: 1, cancelled: 0, skipped: 0 },
  );

  // Verify runAllProfiles returns ok: false when a runner fails
  const failedRun = runAllProfiles({
    profiles: [APPROVED_TEST_PROFILES[0]],
    sourceEnv: hostileEnv,
    tsxCliPath: "scripts/does-not-exist-test-runner.mjs",
  });
  assert.equal(failedRun.ok, false);
  assert.equal(failedRun.profiles[0].passed, false);
  assert.notEqual(failedRun.profiles[0].exitCode, 0);
});

test("P1.3-P3 public /api/catalogue enforces country and search length bounds, Unicode support, and duplicate rejection", () => {
  assert.equal(CATALOGUE_COUNTRY_MAX_LENGTH, 100);
  assert.equal(CATALOGUE_SEARCH_MAX_LENGTH, 128);

  // Valid filters & international Unicode names
  assert.deepEqual(parseCatalogueQueryParams(new URLSearchParams("country=South+Africa&search=Champions")), {
    ok: true,
    country: "South Africa",
    type: undefined,
    current: undefined,
    season: undefined,
    search: "champions",
    includeTimezones: false,
  });

  const unicodeCountry = parseCatalogueQueryParams(new URLSearchParams("country=Côte+d'Ivoire&search=São+Tomé+Türkiye+Jリーグ"));
  assert.equal(unicodeCountry.ok, true);
  assert.equal(unicodeCountry.country, "Côte d'Ivoire");
  assert.equal(unicodeCountry.search, "são tomé türkiye jリーグ");

  // Exact boundary lengths accepted (100 country chars, 128 search chars, including Unicode code points)
  const exactCountry = parseCatalogueQueryParams(new URLSearchParams(`country=${"é".repeat(100)}`));
  assert.equal(exactCountry.ok, true);
  assert.equal(Array.from(exactCountry.country).length, 100);

  const exactSearch = parseCatalogueQueryParams(new URLSearchParams(`search=${"a".repeat(128)}`));
  assert.equal(exactSearch.ok, true);
  assert.equal(Array.from(exactSearch.search).length, 128);

  // Oversized inputs rejected before hitting cache/provider
  const overCountry = parseCatalogueQueryParams(new URLSearchParams(`country=${"a".repeat(101)}`));
  assert.equal(overCountry.ok, false);
  assert.match(overCountry.error, /100/);

  const overSearch = parseCatalogueQueryParams(new URLSearchParams(`search=${"b".repeat(129)}`));
  assert.equal(overSearch.ok, false);
  assert.match(overSearch.error, /128/);

  // Excessively whitespace-padded input rejected
  const padded = parseCatalogueQueryParams(new URLSearchParams(`country=${" ".repeat(250)}`));
  assert.equal(padded.ok, false);

  // Empty / short whitespace values normalized cleanly to omitted filters
  const emptyParams = parseCatalogueQueryParams(new URLSearchParams("country=+++&search="));
  assert.equal(emptyParams.ok, true);
  assert.equal(emptyParams.country, undefined);
  assert.equal(emptyParams.search, undefined);

  // Duplicate query parameters rejected deterministically
  assert.equal(parseCatalogueQueryParams(new URLSearchParams("country=Brazil&country=England")).ok, false);
  assert.equal(parseCatalogueQueryParams(new URLSearchParams("search=cup&search=league")).ok, false);
  assert.equal(parseCatalogueQueryParams(new URLSearchParams("type=cup&type=league")).ok, false);

  // Confirm route validates BEFORE invoking provider/cache functions
  const routeSrc = readFileSync("src/app/api/catalogue/route.ts", "utf8");
  const parseIdx = routeSrc.indexOf("parseCatalogueQueryParams(");
  const fetchIdx = routeSrc.indexOf("getCountries()");
  assert.ok(parseIdx > 0 && fetchIdx > parseIdx, "parseCatalogueQueryParams must run before getCountries/getCompetitionCatalog");
});
