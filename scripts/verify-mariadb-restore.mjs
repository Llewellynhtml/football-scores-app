import assert from "node:assert/strict";
import mysql from "mysql2/promise";
import { pathToFileURL } from "node:url";
import { requireIsolatedLocalMariaDb } from "./lib/mariadb-local-guard.mjs";

const REQUIRED_TABLES = ["football_api_attempts", "football_api_usage_daily", "football_cache_leases", "football_maintenance_runs", "football_provider_cache", "football_quota_locks", "schema_migrations"];

export function assertDistinctIsolatedDatabases(source, restored) {
  if (!/^football_scores_test_[a-z0-9_]+$/i.test(source)) throw new Error("Source must be an isolated football_scores_test_* database");
  if (!/^football_scores_test_restore_[a-z0-9_]+$/i.test(restored)) throw new Error("Restore must be an isolated football_scores_test_restore_* database");
  assert.notEqual(restored, source, "Source and restoration database identities must differ");
}

export function assertMigrationHistoriesMatch(source, restored) {
  assert.deepEqual(restored, source, "Restored migration versions or checksums differ");
}

async function main() {
  const source = requireIsolatedLocalMariaDb("backup verification");
  const target = process.env.MARIADB_RESTORE_DATABASE ?? "";
  assertDistinctIsolatedDatabases(source.database, target);
  const options = { host: source.host, port: Number(process.env.MYSQL_PORT ?? 3306), user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, timezone: "Z" };
  const sourceDb = await mysql.createConnection({ ...options, database: source.database });
  const restoredDb = await mysql.createConnection({ ...options, database: target });
  try {
    const [sourceTables] = await sourceDb.execute("SELECT TABLE_NAME tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
    const [restoredTables] = await restoredDb.execute("SELECT TABLE_NAME tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME");
    const sourceNames = sourceTables.map(({ tableName }) => tableName);
    const restoredNames = restoredTables.map(({ tableName }) => tableName);
    assert.deepEqual(sourceNames, REQUIRED_TABLES, "Source table set is incomplete or unexpected");
    assert.deepEqual(restoredNames, sourceNames, "Restored table set differs from source");
    const results = [];
    for (const tableName of sourceNames) {
      if (!/^[a-z0-9_]+$/i.test(tableName)) throw new Error("Unsafe table name returned by catalogue");
      const [[sourceCount]] = await sourceDb.query(`SELECT COUNT(*) amount FROM \`${tableName}\``);
      const [[restoredCount]] = await restoredDb.query(`SELECT COUNT(*) amount FROM \`${tableName}\``);
      assert.equal(Number(restoredCount.amount), Number(sourceCount.amount), `Row count differs for ${tableName}`);
      results.push({ tableName, rows: Number(sourceCount.amount) });
    }
    const [sourceHistory] = await sourceDb.execute("SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version");
    const [restoredHistory] = await restoredDb.execute("SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version");
    assertMigrationHistoriesMatch(sourceHistory, restoredHistory);
    const [[sourceCache]] = await sourceDb.query("SELECT COUNT(*) amount,COALESCE(SHA2(GROUP_CONCAT(SHA2(payload,256) ORDER BY cache_key SEPARATOR ''),256),'empty') digest FROM football_provider_cache");
    const [[restoredCache]] = await restoredDb.query("SELECT COUNT(*) amount,COALESCE(SHA2(GROUP_CONCAT(SHA2(payload,256) ORDER BY cache_key SEPARATOR ''),256),'empty') digest FROM football_provider_cache");
    assert.deepEqual(restoredCache, sourceCache);
    console.log(JSON.stringify({ ok: true, source: source.database, restored: target, tables: results, migrations: sourceHistory, representativeCache: sourceCache }, null, 2));
  } finally { await sourceDb.end(); await restoredDb.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
