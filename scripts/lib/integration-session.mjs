import { assertServerMatchesMigrationEngine } from "./sql-migration-plan.mjs";

export const TIMESTAMP_PRECISION_METADATA_SQL = "SELECT DATETIME_PRECISION AS datetime_precision FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='schema_migrations' AND COLUMN_NAME='applied_at'";

export function integrationSessionProfile(engine, lockWaitTimeout = 5) {
  if (engine !== "mariadb" && engine !== "mysql") throw new Error(`Unsupported integration database engine: ${engine}`);
  return {
    engine,
    lockWaitTimeout,
    sqlMode: engine === "mysql"
      ? "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION"
      : "STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION",
    setInnoDbStrictMode: engine === "mariadb",
  };
}

export function assertIntegrationSession({ target, profile, identity, session }) {
  if (identity?.selected_database !== target.database) throw new Error("Integration session selected an unexpected database");
  assertServerMatchesMigrationEngine(target.engine, identity?.version ?? "", identity?.version_comment ?? "");
  if (session?.time_zone !== "+00:00"
    || !/READ-COMMITTED/i.test(session?.isolation_level ?? "")
    || session?.sql_mode !== profile.sqlMode
    || Number(session?.strict_mode) !== 1
    || Number(session?.lock_wait) !== profile.lockWaitTimeout) {
    throw new Error(`${target.engine} integration session settings could not be verified`);
  }
}

export async function initializeIntegrationSession(connection, target, lockWaitTimeout = 5) {
  const profile = integrationSessionProfile(target.engine, lockWaitTimeout);
  const [identityRows] = await connection.query("SELECT DATABASE() selected_database,VERSION() version,@@version_comment version_comment");
  await connection.query("SET SESSION time_zone='+00:00'");
  await connection.query("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED");
  await connection.query("SET SESSION sql_mode=?", [profile.sqlMode]);
  if (profile.setInnoDbStrictMode) await connection.query("SET SESSION innodb_strict_mode=ON");
  await connection.query("SET SESSION innodb_lock_wait_timeout=?", [profile.lockWaitTimeout]);
  const strictProjection = profile.setInnoDbStrictMode ? "@@session.innodb_strict_mode" : "1";
  const [sessionRows] = await connection.query(`SELECT @@session.time_zone time_zone,@@session.transaction_isolation isolation_level,@@session.sql_mode sql_mode,${strictProjection} strict_mode,@@session.innodb_lock_wait_timeout lock_wait`);
  assertIntegrationSession({ target, profile, identity: identityRows[0], session: sessionRows[0] });
  return { identity: identityRows[0], session: sessionRows[0], profile };
}

export async function acquireInitializedIntegrationConnection(pool, target, lockWaitTimeout = 5) {
  const connection = await pool.getConnection();
  try {
    await initializeIntegrationSession(connection, target, lockWaitTimeout);
    return connection;
  } catch (error) {
    connection.destroy();
    throw new Error("Integration database session initialization failed", { cause: error });
  }
}

export function assertGeneratedUtcTimestamp(row, maximumDifferenceUs = 2_000_000) {
  if (!Number.isFinite(Number(row?.difference_us)) || Number(row.difference_us) > maximumDifferenceUs || !/\.\d{6}$/.test(row?.applied_at ?? "")) {
    throw new Error("Generated UTC timestamp did not preserve bounded six-digit precision");
  }
}

export function assertExactMicrosecondTimestamp(actual, expected) {
  if (!/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{6}$/.test(expected) || actual !== expected) {
    throw new Error("Microsecond timestamp did not round-trip exactly");
  }
}

export function assertTimestampPrecisionMetadata(rows) {
  if (!Array.isArray(rows) || rows.length !== 1) {
    throw new Error("Timestamp precision metadata must contain exactly one record");
  }
  const precision = Number(rows[0]?.datetime_precision);
  if (!Number.isFinite(precision) || precision !== 6) {
    throw new Error("Timestamp metadata must report six-digit fractional precision");
  }
  return precision;
}
