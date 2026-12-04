import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { migrationChecksum, validateMigrationChecksums, validateMigrationHistory } from "../../scripts/lib/mariadb-migrations.mjs";
import { assertServerMatchesMigrationEngine, assertUniqueMigrationIdentities, migrationPlanIdentities, resolveMigrationPlan } from "../../scripts/lib/sql-migration-plan.mjs";

const approved = Object.freeze({
  "001_schema_migrations.sql": "b1d4dd0a3f19abc76b153eb15322b09b763432ba2cd3e487b171ce4c3dbb9151",
  "002_cache_and_quota.sql": "14ebf7f03af20d198af541c8e21d0dd2c0d916cf39780c9bb57206e1ae5b55a4",
  "003_maintenance.sql": "9e2dbeb0d3d71b6ef76a8c069285b03d1a15e008c6285cc85b2d06ba8ca1218b",
});

test("engine-specific migration plans are deterministic and preserve shared identities", async () => {
  const maria = await resolveMigrationPlan("mariadb");
  const mysql = await resolveMigrationPlan("mysql");
  assert.deepEqual(migrationPlanIdentities(maria), ["001_schema_migrations.sql", "002_cache_and_quota.sql", "003_maintenance.sql"]);
  assert.deepEqual(migrationPlanIdentities(mysql), ["001_schema_migrations.mysql.sql", "002_cache_and_quota.sql", "003_maintenance.sql"]);
  assert.notEqual(maria[0].checksum, mysql[0].checksum);
  assert.equal(maria[1].checksum, mysql[1].checksum);
  assert.equal(maria[2].checksum, mysql[2].checksum);
});

test("original migrations remain byte-for-byte at approved checksums", async () => {
  for (const [identity, checksum] of Object.entries(approved)) {
    const sql = await readFile(new URL(`../../mariadb/migrations/${identity}`, import.meta.url), "utf8");
    assert.equal(migrationChecksum(sql), checksum);
  }
});

test("unsupported engines, duplicate identities and server mismatches fail closed", async () => {
  await assert.rejects(resolveMigrationPlan("postgres"), /Unsupported/);
  assert.throws(() => assertUniqueMigrationIdentities(["001.sql", "001.sql"]), /Duplicate/);
  assert.doesNotThrow(() => assertServerMatchesMigrationEngine("mariadb", "11.8.9-MariaDB", "MariaDB Server"));
  assert.doesNotThrow(() => assertServerMatchesMigrationEngine("mysql", "8.4.7", "MySQL Community Server"));
  assert.throws(() => assertServerMatchesMigrationEngine("mysql", "11.8.9-MariaDB", "MariaDB Server"), /mismatch/);
});

test("valid engine histories pass while mixed, incomplete and tampered histories fail", async () => {
  const tables = ["football_api_attempts", "football_api_usage_daily", "football_cache_leases", "football_maintenance_runs", "football_provider_cache", "football_quota_locks", "schema_migrations"];
  for (const engine of ["mariadb", "mysql"]) {
    const plan = await resolveMigrationPlan(engine);
    const files = migrationPlanIdentities(plan);
    const records = plan.map(({ identity, checksum }) => ({ version: identity, checksum_sha256: checksum }));
    assert.doesNotThrow(() => validateMigrationHistory({ files, records, existingTables: tables, migrationTableExists: true }));
    assert.doesNotThrow(() => validateMigrationChecksums(plan, records));
    const mixed = structuredClone(records);
    mixed[0].version = engine === "mysql" ? "001_schema_migrations.sql" : "001_schema_migrations.mysql.sql";
    assert.throws(() => validateMigrationHistory({ files, records: mixed, existingTables: tables, migrationTableExists: true }), /unknown/);
    const tampered = structuredClone(records);
    tampered[1].checksum_sha256 = "0".repeat(64);
    assert.throws(() => validateMigrationChecksums(plan, tampered), /checksum changed/);
    assert.throws(() => validateMigrationHistory({ files, records: records.slice(0, 1), existingTables: tables, migrationTableExists: true }), /schema state/);
    assert.throws(() => validateMigrationHistory({ files, records: records.slice(0, 2), existingTables: tables, migrationTableExists: true }), /schema state/);
  }
});

test("migration runner validates identity and history before executing migration SQL", async () => {
  const runner = await readFile(new URL("../../scripts/mariadb-migrate.mjs", import.meta.url), "utf8");
  const execution = runner.indexOf("await connection.query(sql)");
  for (const gate of ["assertServerMatchesMigrationEngine", "validateMigrationHistory", "validateMigrationChecksums"]) {
    assert.ok(runner.indexOf(`${gate}(`) < execution, `${gate} must run before migration SQL`);
  }
  assert.doesNotMatch(runner, /MIGRATION_DIRECTORY|replaceAll\([^)]*UTC_TIMESTAMP/);
});
