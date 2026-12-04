import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import mysql from "mysql2/promise";
import { acquireInitializedIntegrationConnection, assertExactMicrosecondTimestamp, assertGeneratedUtcTimestamp, assertTimestampPrecisionMetadata, initializeIntegrationSession, TIMESTAMP_PRECISION_METADATA_SQL } from "./lib/integration-session.mjs";
import { requireIsolatedLocalMariaDb, requireLoopbackMockProvider } from "./lib/mariadb-local-guard.mjs";

const target = requireIsolatedLocalMariaDb("integration tests");
requireLoopbackMockProvider("integration tests");
const serverIdleTimeoutSeconds = Number(process.env.MARIADB_TEST_SERVER_IDLE_TIMEOUT_SECONDS ?? 20);
if (!Number.isInteger(serverIdleTimeoutSeconds) || serverIdleTimeoutSeconds < 2 || serverIdleTimeoutSeconds > 30) {
  throw new Error("MARIADB_TEST_SERVER_IDLE_TIMEOUT_SECONDS must be an integer from 2 to 30");
}
const pool = mysql.createPool({
  host: process.env.MYSQL_HOST, port: Number(process.env.MYSQL_PORT ?? 3306), database: process.env.MYSQL_DATABASE,
  user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, connectionLimit: 5, maxIdle: 2,
  idleTimeout: (serverIdleTimeoutSeconds + 10) * 1000, queueLimit: 50, waitForConnections: true,
  timezone: "Z", enableKeepAlive: true, dateStrings: true, decimalNumbers: true,
});
const key = `m1-${randomUUID()}`;
const constraintKey = `constraints-${randomUUID()}`;
const owner1 = Buffer.from(randomUUID().replaceAll("-", ""), "hex");
const owner2 = Buffer.from(randomUUID().replaceAll("-", ""), "hex");

async function acquire() {
  return acquireInitializedIntegrationConnection(pool, target, 5);
}

async function rollbackAndRelease(connection, transactionOpen) {
  try {
    if (transactionOpen) await connection.rollback();
  } finally {
    connection.release();
  }
}

async function cleanupFixtures() {
  const connection = await acquire();
  try {
    await connection.execute("DELETE FROM football_provider_cache WHERE cache_key IN (?,?)", [constraintKey, `${constraintKey}-invalid-json`]);
    await connection.execute("DELETE FROM football_cache_leases WHERE cache_key IN (?,?,?)", [key, `${constraintKey}-invalid-lease`, constraintKey]);
    await connection.execute("DELETE FROM football_api_usage_daily WHERE quota_scope=?", [`${constraintKey}-invalid-usage`]);
    await connection.execute("DELETE FROM football_quota_locks WHERE quota_scope=?", [key]);
  } finally { connection.release(); }
}

try {
  const connection = await acquire();
  let transactionOpen = false;
  try {
    await connection.beginTransaction();
    transactionOpen = true;
    await connection.execute("INSERT INTO football_quota_locks(quota_scope,touched_at) VALUES(?,UTC_TIMESTAMP(6))", [key]);
    await connection.rollback();
    transactionOpen = false;
    const [rolledBack] = await connection.execute("SELECT COUNT(*) amount FROM football_quota_locks WHERE quota_scope=?", [key]);
    assert.equal(Number(rolledBack[0].amount), 0);
  } finally {
    await rollbackAndRelease(connection, transactionOpen);
  }

  const acquireLease = async (owner) => {
    const leaseConnection = await acquire();
    let transactionOpen = false;
    try {
      await leaseConnection.beginTransaction();
      transactionOpen = true;
      const upsert = target.engine === "mysql"
        ? `INSERT INTO football_cache_leases(cache_key,owner_token,acquired_at,lease_expires_at) VALUES(?,?,UTC_TIMESTAMP(6),TIMESTAMPADD(SECOND,5,UTC_TIMESTAMP(6))) AS incoming ON DUPLICATE KEY UPDATE owner_token=IF(football_cache_leases.lease_expires_at<=UTC_TIMESTAMP(6),incoming.owner_token,football_cache_leases.owner_token),acquired_at=IF(football_cache_leases.lease_expires_at<=UTC_TIMESTAMP(6),incoming.acquired_at,football_cache_leases.acquired_at),lease_expires_at=IF(football_cache_leases.lease_expires_at<=UTC_TIMESTAMP(6),incoming.lease_expires_at,football_cache_leases.lease_expires_at)`
        : `INSERT INTO football_cache_leases(cache_key,owner_token,acquired_at,lease_expires_at) VALUES(?,?,UTC_TIMESTAMP(6),TIMESTAMPADD(SECOND,5,UTC_TIMESTAMP(6))) ON DUPLICATE KEY UPDATE owner_token=IF(lease_expires_at<=UTC_TIMESTAMP(6),VALUES(owner_token),owner_token),acquired_at=IF(lease_expires_at<=UTC_TIMESTAMP(6),VALUES(acquired_at),acquired_at),lease_expires_at=IF(lease_expires_at<=UTC_TIMESTAMP(6),VALUES(lease_expires_at),lease_expires_at)`;
      await leaseConnection.execute(upsert, [key, owner]);
      const [rows] = await leaseConnection.execute("SELECT owner_token=? owned FROM football_cache_leases WHERE cache_key=? FOR UPDATE", [owner, key]);
      await leaseConnection.commit();
      transactionOpen = false;
      return Boolean(rows[0].owned);
    } finally {
      await rollbackAndRelease(leaseConnection, transactionOpen);
    }
  };
  const leaseResults = await Promise.all([acquireLease(owner1), acquireLease(owner2)]);
  assert.equal(leaseResults.filter(Boolean).length, 1);

  const idle = await acquire();
  const [idleIdentity] = await idle.query("SELECT CONNECTION_ID() connection_id,@@session.wait_timeout wait_timeout");
  const firstConnectionId = Number(idleIdentity[0].connection_id);
  assert.equal(Number(idleIdentity[0].wait_timeout), serverIdleTimeoutSeconds);
  idle.release();
  await new Promise((resolve) => setTimeout(resolve, (serverIdleTimeoutSeconds + 1) * 1000));
  const recovered = await acquire();
  try {
    const [recoveredIdentity] = await recovered.query("SELECT CONNECTION_ID() connection_id,1 ok");
    assert.equal(Number(recoveredIdentity[0].ok), 1);
    assert.notEqual(Number(recoveredIdentity[0].connection_id), firstConnectionId);
  } finally { recovered.release(); }

  const constraintConnection = await acquire();
  try {
    await constraintConnection.execute("INSERT INTO football_provider_cache(cache_key,payload,expires_at,stale_until,updated_at) VALUES(?,CAST(? AS CHAR),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))", [constraintKey, '{"valid":true}']);
    await assert.rejects(constraintConnection.execute("INSERT INTO football_provider_cache(cache_key,payload,expires_at,stale_until,updated_at) VALUES(?,CAST(? AS CHAR),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6),UTC_TIMESTAMP(6))", [`${constraintKey}-invalid-json`, "not-json"]));
    await assert.rejects(constraintConnection.execute("INSERT INTO football_cache_leases(cache_key,owner_token,acquired_at,lease_expires_at) VALUES(?,?,UTC_TIMESTAMP(6),TIMESTAMPADD(SECOND,-1,UTC_TIMESTAMP(6)))", [`${constraintKey}-invalid-lease`, owner1]));
    await assert.rejects(constraintConnection.execute("INSERT INTO football_api_usage_daily(quota_scope,day,outbound_calls,failed_calls,successful_responses,http_errors,provider_errors,network_errors,timeouts) VALUES(?,UTC_DATE(),1,0,0,0,0,0,0)", [`${constraintKey}-invalid-usage`]));
  } finally { constraintConnection.release(); }

  if (target.engine === "mysql") {
    const generatedVersion = `mysql-default-${randomUUID()}`.slice(0, 64);
    const exactVersion = `mysql-exact-${randomUUID()}`.slice(0, 64);
    const timestampConnection = await acquire();
    let timestampEvidence;
    let insertedTimestampRecords = 0;
    try {
      await timestampConnection.query("SET SESSION time_zone='+05:00'");
      await timestampConnection.execute("INSERT INTO schema_migrations(version,checksum_sha256) VALUES(?,?)", [generatedVersion, "f".repeat(64)]);
      insertedTimestampRecords += 1;
      const [generated] = await timestampConnection.execute("SELECT ABS(TIMESTAMPDIFF(MICROSECOND,applied_at,UTC_TIMESTAMP(6))) difference_us,DATE_FORMAT(applied_at,'%Y-%m-%d %H:%i:%s.%f') applied_at FROM schema_migrations WHERE version=?", [generatedVersion]);
      assertGeneratedUtcTimestamp(generated[0]);
      await timestampConnection.execute("INSERT INTO schema_migrations(version,checksum_sha256,applied_at) VALUES(?,?,?)", [exactVersion, "e".repeat(64), "2026-11-25 12:34:56.123456"]);
      insertedTimestampRecords += 1;
      const [exact] = await timestampConnection.execute("SELECT DATE_FORMAT(applied_at,'%Y-%m-%d %H:%i:%s.%f') applied_at FROM schema_migrations WHERE version=?", [exactVersion]);
      assertExactMicrosecondTimestamp(exact[0].applied_at, "2026-11-25 12:34:56.123456");
      const [precisionRows] = await timestampConnection.execute(TIMESTAMP_PRECISION_METADATA_SQL);
      const datetimePrecision = assertTimestampPrecisionMetadata(precisionRows);
      timestampEvidence = {
        metadataRowCount: precisionRows.length,
        datetimePrecision,
        utcDefaultDifferenceUs: Number(generated[0].difference_us),
        utcDefaultAppliedAt: generated[0].applied_at,
        exactMicrosecondRoundTrip: exact[0].applied_at,
      };
    } finally {
      try {
        await timestampConnection.query("SET SESSION time_zone='+00:00'");
        const [cleanupResult] = await timestampConnection.execute("DELETE FROM schema_migrations WHERE version IN (?,?)", [generatedVersion, exactVersion]);
        assert.equal(Number(cleanupResult.affectedRows), insertedTimestampRecords);
        await initializeIntegrationSession(timestampConnection, target, 5);
        timestampConnection.release();
        if (timestampEvidence) console.log(JSON.stringify({ timestampVerification: { ...timestampEvidence, temporaryRecordsCleaned: true, sessionRestoredAndVerified: true } }));
      } catch (error) {
        timestampConnection.destroy();
        throw error;
      }
    }
  }
  console.log(`${target.engine} isolated session, constraints, rollback, concurrent lease, server-idle recovery and timestamp checks passed`);
} finally {
  try { await cleanupFixtures(); } finally { await pool.end(); }
}
