import mysql from "mysql2/promise";
import { requireIsolatedLocalMariaDb } from "./lib/mariadb-local-guard.mjs";
import { classifyMigration, validateMigrationChecksums, validateMigrationHistory } from "./lib/mariadb-migrations.mjs";
import { assertServerMatchesMigrationEngine, migrationPlanIdentities, resolveMigrationPlan } from "./lib/sql-migration-plan.mjs";

const target = requireIsolatedLocalMariaDb("migration");

const connection = await mysql.createConnection({
  host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT ?? 3306), database: process.env.MYSQL_DATABASE,
  user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, timezone: "Z", multipleStatements: true,
});
try {
  const [identity] = await connection.query("SELECT DATABASE() selected_database,VERSION() version,@@version_comment version_comment");
  if (identity[0].selected_database !== target.database) throw new Error("Selected database identity changed before migration");
  assertServerMatchesMigrationEngine(target.engine, identity[0].version, identity[0].version_comment);
  await connection.query("SET SESSION time_zone='+00:00'");
  const sqlMode = target.engine === "mysql" ? "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION" : "STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION";
  await connection.query("SET SESSION sql_mode=?", [sqlMode]);
  const plan = await resolveMigrationPlan(target.engine);
  const files = migrationPlanIdentities(plan);
  const [databaseTables] = await connection.execute(
    "SELECT TABLE_NAME tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME",
  );
  let migrationTableExists = databaseTables.some((table) => table.tableName === "schema_migrations");
  const [history] = migrationTableExists
    ? await connection.execute("SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version")
    : [[]];
  validateMigrationHistory({
    files, records: history, existingTables: databaseTables.map((table) => table.tableName), migrationTableExists,
  });
  validateMigrationChecksums(plan, history);
  for (const migration of plan) {
    const { identity: file, sql, checksum } = migration;
    if (migrationTableExists) {
      const [rows] = await connection.execute("SELECT checksum_sha256 FROM schema_migrations WHERE version=?", [file]);
      if (classifyMigration(rows[0]?.checksum_sha256, checksum, file) === "unchanged") {
        console.log(`unchanged ${file}`);
        continue;
      }
    }
    await connection.query(sql);
    migrationTableExists = true;
    await connection.execute(
      "INSERT INTO schema_migrations(version,checksum_sha256,applied_at) VALUES(?,?,UTC_TIMESTAMP(6))",
      [file, checksum],
    );
    console.log(`applied ${file}`);
  }
} finally { await connection.end(); }
