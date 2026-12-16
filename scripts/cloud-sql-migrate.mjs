import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import mysql from "mysql2/promise";
import {
  requireApprovedCloudSqlMigration,
  verifyCloudSqlDatabaseIdentity,
  verifyCloudSqlMigrationSession,
  verifyMigrationWorkloadIdentity,
} from "./lib/cloud-sql-hosted-guard.mjs";
import { classifyMigration, validateMigrationChecksums, validateMigrationHistory } from "./lib/mariadb-migrations.mjs";
import { migrationPlanIdentities, resolveMigrationPlan } from "./lib/sql-migration-plan.mjs";

const metadataIdentityUrl = "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email";

export async function readGoogleWorkloadIdentity(fetchImpl = fetch) {
  const response = await fetchImpl(metadataIdentityUrl, { headers: { "Metadata-Flavor": "Google" }, signal: AbortSignal.timeout(3_000), redirect: "error" });
  if (!response.ok || response.headers.get("metadata-flavor")?.toLowerCase() !== "google") throw new Error("Trusted Google workload identity metadata is unavailable");
  const serviceAccount = (await response.text()).trim();
  if (!/^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i.test(serviceAccount)) throw new Error("Google workload identity metadata is invalid");
  return { serviceAccount };
}

async function readSchemaSnapshot(connection) {
  const [databaseTables] = await connection.execute(
    "SELECT TABLE_NAME tableName FROM information_schema.TABLES WHERE TABLE_SCHEMA=DATABASE() ORDER BY TABLE_NAME",
  );
  const tableNames = databaseTables.map((table) => table.tableName);
  const migrationTableExists = tableNames.includes("schema_migrations");
  const [history] = migrationTableExists
    ? await connection.execute("SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version")
    : [[]];
  return { tableNames, migrationTableExists, history };
}

export async function runCloudSqlMigration({
  env = process.env,
  createConnection = (options) => mysql.createConnection(options),
  resolvePlan = resolveMigrationPlan,
  log = (record) => console.info(JSON.stringify(record)),
  errorLog = (record) => console.error(JSON.stringify(record)),
  onTimeout = () => process.exit(1),
  readWorkloadIdentity = readGoogleWorkloadIdentity,
} = {}) {
  const startedAt = performance.now();
  const target = requireApprovedCloudSqlMigration(env);
  const lockName = `football-scores-migrate:${target.database}`;

  let timedOut = false;
  const timeout = setTimeout(() => {
    timedOut = true;
    errorLog({
      severity: "ERROR",
      event: "cloud_sql_migration_timeout",
      projectHash: target.projectHash,
      instanceHash: target.instanceHash,
      timeoutMs: target.timeoutMs,
      timestamp: new Date().toISOString(),
    });
    onTimeout();
  }, target.timeoutMs);
  timeout.unref?.();

  let connection;
  let locked = false;
  try {
    verifyMigrationWorkloadIdentity(target, await readWorkloadIdentity());
    connection = await createConnection({
      socketPath: target.socketPath,
      database: target.database,
      user: env.MYSQL_USER,
      password: env.MYSQL_PASSWORD,
      timezone: "Z",
      multipleStatements: true,
      connectTimeout: 10_000,
    });

    const [identity] = await connection.query(
      "SELECT DATABASE() selected_database,VERSION() version,@@version_comment version_comment,CURRENT_USER() authenticated_user",
    );
    verifyCloudSqlDatabaseIdentity(target, identity[0]);
    const serverVersion = String(identity[0].version);

    await connection.query("SET SESSION time_zone='+00:00'");
    await connection.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
    await connection.query("SET SESSION sql_mode='STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
    await connection.query("SET SESSION innodb_lock_wait_timeout=5");
    const [sessionRows] = await connection.query(
      "SELECT @@session.time_zone time_zone,@@session.transaction_isolation isolation_level,@@session.sql_mode sql_mode,@@session.innodb_lock_wait_timeout lock_wait",
    );
    verifyCloudSqlMigrationSession(sessionRows[0]);

    const [lockRows] = await connection.execute("SELECT GET_LOCK(?, 5) acquired", [lockName]);
    if (Number(lockRows[0]?.acquired) !== 1) {
      throw new Error("Could not acquire the Cloud SQL migration lock");
    }
    locked = true;

    const plan = await resolvePlan("mysql");
    const files = migrationPlanIdentities(plan);

    const initialSnapshot = await readSchemaSnapshot(connection);
    validateMigrationHistory({
      files,
      records: initialSnapshot.history,
      existingTables: initialSnapshot.tableNames,
      migrationTableExists: initialSnapshot.migrationTableExists,
    });
    validateMigrationChecksums(plan, initialSnapshot.history);

    let migrationTableExists = initialSnapshot.migrationTableExists;
    const applied = [];
    const unchanged = [];

    for (let index = 0; index < plan.length; index += 1) {
      if (timedOut) throw new Error("Cloud SQL migration execution exceeded bounded timeout");
      const migration = plan[index];
      if (migrationTableExists) {
        const [rows] = await connection.execute(
          "SELECT checksum_sha256 FROM schema_migrations WHERE version=?",
          [migration.identity],
        );
        if (classifyMigration(rows[0]?.checksum_sha256, migration.checksum, migration.identity) === "unchanged") {
          unchanged.push(migration.identity);
          continue;
        }
      }

      const stepStartedAt = performance.now();
      await connection.query(migration.sql);
      migrationTableExists = true;
      await connection.execute(
        "INSERT INTO schema_migrations(version,checksum_sha256,applied_at) VALUES(?,?,UTC_TIMESTAMP(6))",
        [migration.identity, migration.checksum],
      );

      // Post-DDL revalidation detects partial-DDL divergence immediately after every step.
      const postStepSnapshot = await readSchemaSnapshot(connection);
      validateMigrationHistory({
        files,
        records: postStepSnapshot.history,
        existingTables: postStepSnapshot.tableNames,
        migrationTableExists: postStepSnapshot.migrationTableExists,
      });
      validateMigrationChecksums(plan, postStepSnapshot.history);
      if (postStepSnapshot.history.length !== index + 1) {
        throw new Error(`Post-migration history divergence detected after ${migration.identity}`);
      }

      const stepDurationMs = Math.round(performance.now() - stepStartedAt);
      applied.push({ identity: migration.identity, checksum: migration.checksum, durationMs: stepDurationMs });
      log({
        severity: "INFO",
        event: "cloud_sql_migration_applied",
        projectHash: target.projectHash,
        instanceHash: target.instanceHash,
        engine: "mysql",
        serverVersion,
        migration: migration.identity,
        checksum: migration.checksum,
        durationMs: stepDurationMs,
        timestamp: new Date().toISOString(),
      });
    }

    const totalDurationMs = Math.round(performance.now() - startedAt);
    const summary = {
      severity: "INFO",
      event: "cloud_sql_migration_complete",
      projectHash: target.projectHash,
      instanceHash: target.instanceHash,
      engine: "mysql",
      serverVersion,
      totalMigrations: plan.length,
      appliedCount: applied.length,
      unchangedCount: unchanged.length,
      durationMs: totalDurationMs,
      timestamp: new Date().toISOString(),
    };
    log(summary);
    return { ...summary, applied, unchanged };
  } finally {
    clearTimeout(timeout);
    if (connection && locked) {
      await connection.execute("SELECT RELEASE_LOCK(?)", [lockName]).catch(() => undefined);
    }
    if (connection) {
      await connection.end().catch(() => undefined);
    }
  }
}

const isEntrypoint = process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;
if (isEntrypoint) {
  runCloudSqlMigration().catch((error) => {
    console.error(JSON.stringify({
      severity: "ERROR",
      event: "cloud_sql_migration_failed",
      errorType: error instanceof Error ? error.name : "Error",
      message: error instanceof Error ? error.message : "Migration failed",
      timestamp: new Date().toISOString(),
    }));
    process.exitCode = 1;
  });
}
