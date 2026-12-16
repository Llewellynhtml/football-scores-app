import test from "node:test";
import assert from "node:assert/strict";
import { assertServerEngine, sessionProfile, sqlDatabaseEngine, validateMysqlConnectionSettings } from "./database/mysql-engine.ts";
import { cacheUpsertSql, leaseUpsertSql, usageUpsertSql } from "./database/mysql-sql.ts";
import { readFileSync } from "node:fs";
import yaml from "js-yaml";
import { assertDistinctIsolatedDatabases, assertMigrationHistoriesMatch } from "../../scripts/verify-mariadb-restore.mjs";
import { syntheticProviderPolicy } from "./football-synthetic-provider.ts";

function workflowConfiguration(relativePath, buildStepName) {
  const source = readFileSync(new URL(relativePath, import.meta.url), "utf8");
  const document = yaml.load(source);
  const job = Object.values(document.jobs)[0];
  const stringify = (environment = {}) => Object.fromEntries(Object.entries(environment).map(([name, value]) => [name, String(value)]));
  const runtime = stringify(job.env);
  const buildStep = job.steps.find((step) => step.name === buildStepName);
  assert.ok(buildStep, `${buildStepName} must exist`);
  return { source, runtime, build: { ...runtime, ...stringify(buildStep.env) } };
}

test("database engine configuration defaults compatibly and rejects unsupported engines", () => {
  assert.equal(sqlDatabaseEngine({}), "mariadb");
  assert.equal(sqlDatabaseEngine({ SQL_DATABASE_ENGINE: "mysql" }), "mysql");
  assert.throws(() => sqlDatabaseEngine({ SQL_DATABASE_ENGINE: "postgres" }), /mariadb or mysql/);
});

test("configured engine must match an approved server family and version", () => {
  assert.doesNotThrow(() => assertServerEngine("mariadb", "11.8.9-MariaDB", "MariaDB Server"));
  assert.doesNotThrow(() => assertServerEngine("mysql", "8.4.7", "MySQL Community Server - GPL"));
  assert.throws(() => assertServerEngine("mysql", "11.8.9-MariaDB", "MariaDB Server"), /Configured MySQL 8.4/);
  assert.throws(() => assertServerEngine("mariadb", "8.4.7", "MySQL Community Server"), /Configured MariaDB 11.8/);
  assert.throws(() => assertServerEngine("mysql", "8.0.44", "MySQL Community Server"), /unsupported/);
});

test("session profiles keep strict behavior and exclude removed MySQL modes", () => {
  const maria = sessionProfile("mariadb", 5);
  const mysql = sessionProfile("mysql", 5);
  assert.match(maria.sqlMode, /NO_AUTO_CREATE_USER/);
  assert.doesNotMatch(mysql.sqlMode, /NO_AUTO_CREATE_USER/);
  assert.match(mysql.sqlMode, /STRICT_TRANS_TABLES/);
  assert.equal(maria.setInnoDbStrictMode, true);
  assert.equal(mysql.setInnoDbStrictMode, false);
});

test("TCP and Cloud SQL Unix socket modes are mutually exclusive and fail closed", () => {
  assert.deepEqual(validateMysqlConnectionSettings({ MYSQL_HOST: "127.0.0.1" }).mode, "tcp");
  assert.throws(() => validateMysqlConnectionSettings({ MYSQL_HOST: "db.example" }), /MYSQL_SSL_CA/);
  assert.doesNotThrow(() => validateMysqlConnectionSettings({ MYSQL_HOST: "db.example", MYSQL_SSL_CA: "certificate" }));
  const cloud = { MYSQL_CONNECTION_MODE: "cloudsql-unix", INSTANCE_CONNECTION_NAME: "sample-project:eu-west1:football", INSTANCE_UNIX_SOCKET: "/cloudsql/sample-project:eu-west1:football" };
  assert.equal(validateMysqlConnectionSettings(cloud).socketPath, cloud.INSTANCE_UNIX_SOCKET);
  assert.throws(() => validateMysqlConnectionSettings({ ...cloud, MYSQL_HOST: "127.0.0.1" }), /cannot be used/);
  assert.throws(() => validateMysqlConnectionSettings({ ...cloud, INSTANCE_UNIX_SOCKET: "/tmp/wrong" }), /exactly match/);
  const tooLong = `sample-project:eu-west1:${"a".repeat(70)}`;
  assert.throws(() => validateMysqlConnectionSettings({ MYSQL_CONNECTION_MODE: "cloudsql-unix", INSTANCE_CONNECTION_NAME: tooLong, INSTANCE_UNIX_SOCKET: `/cloudsql/${tooLong}` }), /85 characters/);
});

test("MySQL 8.4 upserts use row aliases while MariaDB retains validated VALUES expressions", () => {
  for (const sql of [leaseUpsertSql("mysql"), cacheUpsertSql("mysql"), usageUpsertSql("mysql")]) {
    assert.match(sql, /AS incoming/);
    assert.doesNotMatch(sql, /VALUES\([a-z_]+\)/i);
  }
  assert.match(leaseUpsertSql("mariadb"), /VALUES\(owner_token\)/);
  assert.match(usageUpsertSql("mariadb"), /VALUES\(quota_observed_at\)/);
  assert.match(usageUpsertSql("mysql"), /incoming\.quota_observed_at>=football_api_usage_daily\.quota_observed_at/);
});

test("restore verification rejects identical identities and divergent migration histories", () => {
  assert.doesNotThrow(() => assertDistinctIsolatedDatabases("football_scores_test_ci", "football_scores_test_restore_mysql84"));
  assert.throws(() => assertDistinctIsolatedDatabases("football_scores_test_restore_same", "football_scores_test_restore_same"), /must differ/);
  const history = [{ version: "001_schema_migrations.sql", checksum_sha256: "a".repeat(64) }];
  assert.doesNotThrow(() => assertMigrationHistoriesMatch(history, structuredClone(history)));
  assert.throws(() => assertMigrationHistoriesMatch(history, [{ ...history[0], checksum_sha256: "b".repeat(64) }]), /versions or checksums differ/);
});

test("MySQL workflow preserves isolated identities, load safeguards, ordering and cleanup", () => {
  const workflow = readFileSync(new URL("../../.github/workflows/mysql84-integration.yml", import.meta.url), "utf8");
  assert.match(workflow, /image: mysql:8\.4\.7/);
  assert.match(workflow, /127\.0\.0\.1:3306:3306/);
  assert.match(workflow, /MYSQL_DATABASE: football_scores_test_ci/);
  assert.match(workflow, /- "mysql\/\*\*"/);
  assert.match(workflow, /FOOTBALL_DAILY_REQUEST_LIMIT: "100"/);
  assert.match(workflow, /FOOTBALL_QUOTA_RESERVE: "0"/);
  assert.match(workflow, /FOOTBALL_PER_MINUTE_REQUEST_LIMIT: "100"/);
  assert.match(workflow, /FOOTBALL_PER_MINUTE_RESERVE: "0"/);
  assert.match(workflow, /API_FOOTBALL_PROVIDER_MODE: synthetic-loopback/);
  assert.match(workflow, /API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: http:\/\/127\.0\.0\.1:4310/);
  assert.match(workflow, /MARIADB_TEST_SERVER_IDLE_TIMEOUT_SECONDS: "5"/);
  assert.match(workflow, /SET GLOBAL wait_timeout=5/);
  assert.match(workflow, /name: Reset disposable data after build[\s\S]*DELETE FROM football_provider_cache; DELETE FROM football_cache_leases; DELETE FROM football_api_attempts; DELETE FROM football_api_usage_daily; DELETE FROM football_quota_locks;/);
  assert.match(workflow, /FOOTBALL_QUOTA_SCOPE: mariadb-m3-mysql84-build/);
  assert.match(workflow, /__health[\s\S]*__reset[\s\S]*test:mariadb:load/);
  assert.match(workflow, /A terminated application process is still serving traffic/);
  for (const setting of ["MARIADB_LOAD_REQUESTS", "MARIADB_LOAD_WARM_REQUESTS", "MARIADB_LOAD_CONCURRENCY", "MARIADB_LOAD_CRON_SECRET"]) assert.match(workflow, new RegExp(setting));
  assert.match(workflow, /mysqldump[\s\S]*--single-transaction --quick/);
  assert.match(workflow, /trap cleanup_backup EXIT/);
  assert.ok(workflow.indexOf("Dependencies and static verification") < workflow.indexOf("Verify server and create separated users"));
  assert.match(workflow, /group: mysql84-\$\{\{ github\.ref \}\}/);
});

test("effective MariaDB and MySQL workflow environments satisfy the synthetic-provider policy", () => {
  const maria = workflowConfiguration("../../.github/workflows/mariadb-integration.yml", "Build against loopback mock only");
  const mysql = workflowConfiguration("../../.github/workflows/mysql84-integration.yml", "Build against loopback synthetic provider");
  for (const environment of [maria.runtime, maria.build, mysql.runtime, mysql.build]) {
    assert.equal(syntheticProviderPolicy(environment)?.mode, "synthetic-loopback");
  }
  assert.notEqual(maria.runtime.FOOTBALL_QUOTA_SCOPE, maria.build.FOOTBALL_QUOTA_SCOPE);
  assert.notEqual(mysql.runtime.FOOTBALL_QUOTA_SCOPE, mysql.build.FOOTBALL_QUOTA_SCOPE);
  assert.notEqual(maria.runtime.FOOTBALL_QUOTA_SCOPE, mysql.runtime.FOOTBALL_QUOTA_SCOPE);
  assert.notEqual(maria.build.FOOTBALL_QUOTA_SCOPE, mysql.build.FOOTBALL_QUOTA_SCOPE);
  assert.equal(mysql.runtime.FOOTBALL_QUOTA_SCOPE, "mariadb-m3-mysql84-ci");
  assert.equal(mysql.build.FOOTBALL_QUOTA_SCOPE, "mariadb-m3-mysql84-build");

  for (const rejectedScope of ["mysql84-ci", "mysql84-build", "production", "api-football-default"]) {
    assert.throws(() => syntheticProviderPolicy({ ...mysql.runtime, FOOTBALL_QUOTA_SCOPE: rejectedScope }), /isolated quota scope/);
  }
  assert.throws(() => syntheticProviderPolicy({ ...mysql.runtime, MARIADB_ISOLATED_DATABASE: "false" }), /authorisation/);
  assert.throws(() => syntheticProviderPolicy({ ...mysql.runtime, API_FOOTBALL_KEY: "not-synthetic", API_SPORTS_KEY: "not-synthetic" }), /synthetic provider credential/);
  assert.throws(() => syntheticProviderPolicy({ ...mysql.runtime, API_SPORTS_KEY: "conflicting-key" }), /synthetic provider credential/);
  assert.throws(() => syntheticProviderPolicy({ ...mysql.runtime, API_FOOTBALL_BASE_URL: "https://v3.football.api-sports.io/", API_FOOTBALL_SYNTHETIC_APPROVED_ORIGIN: "https://v3.football.api-sports.io" }), /Real API-Football/);
});
