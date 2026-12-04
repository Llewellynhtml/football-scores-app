import test from "node:test";
import assert from "node:assert/strict";
import {
  acquireInitializedIntegrationConnection,
  assertExactMicrosecondTimestamp,
  assertGeneratedUtcTimestamp,
  assertTimestampPrecisionMetadata,
  initializeIntegrationSession,
  integrationSessionProfile,
  TIMESTAMP_PRECISION_METADATA_SQL,
} from "../../scripts/lib/integration-session.mjs";

function mockConnection(engine, overrides = {}) {
  const calls = [];
  const profile = integrationSessionProfile(engine, 5);
  const identity = engine === "mysql"
    ? { selected_database: "football_scores_test_ci", version: "8.4.7", version_comment: "MySQL Community Server" }
    : { selected_database: "football_scores_test_ci", version: "11.8.9-MariaDB", version_comment: "MariaDB Server" };
  const session = {
    time_zone: "+00:00", isolation_level: "READ-COMMITTED", sql_mode: profile.sqlMode,
    strict_mode: 1, lock_wait: 5, ...overrides,
  };
  return {
    calls,
    destroyed: false,
    async query(sql, parameters) {
      calls.push([sql, parameters]);
      if (sql.startsWith("SELECT DATABASE()")) return [[identity]];
      if (sql.startsWith("SELECT @@session.time_zone")) return [[session]];
      return [[], undefined];
    },
    destroy() { this.destroyed = true; },
  };
}

for (const engine of ["mariadb", "mysql"]) {
  test(`${engine} integration sessions explicitly initialize and verify required settings`, async () => {
    const connection = mockConnection(engine);
    await initializeIntegrationSession(connection, { engine, database: "football_scores_test_ci" }, 5);
    const sql = connection.calls.map(([statement]) => statement);
    assert.ok(sql.indexOf("SET SESSION TRANSACTION ISOLATION LEVEL READ COMMITTED") > sql.indexOf("SET SESSION time_zone='+00:00'"));
    assert.ok(sql.some((statement) => statement === "SET SESSION sql_mode=?"));
    assert.ok(sql.some((statement) => statement.startsWith("SELECT @@session.time_zone")));
    const modeParameters = connection.calls.find(([statement]) => statement === "SET SESSION sql_mode=?")[1];
    assert.equal(modeParameters[0], integrationSessionProfile(engine, 5).sqlMode);
    if (engine === "mysql") assert.doesNotMatch(modeParameters[0], /NO_AUTO_CREATE_USER/);
  });
}

test("incorrectly initialized sessions are rejected and acquired connections are destroyed", async () => {
  const connection = mockConnection("mysql", { isolation_level: "REPEATABLE-READ" });
  const pool = { async getConnection() { return connection; } };
  await assert.rejects(acquireInitializedIntegrationConnection(pool, { engine: "mysql", database: "football_scores_test_ci" }), /initialization failed/);
  assert.equal(connection.destroyed, true);
});

test("timestamp checks retain six fractional digits and exact microseconds", () => {
  assert.doesNotThrow(() => assertGeneratedUtcTimestamp({ difference_us: 12_345, applied_at: "2026-11-25 12:34:56.123456" }));
  assert.throws(() => assertGeneratedUtcTimestamp({ difference_us: 2_000_001, applied_at: "2026-11-25 12:34:56.123456" }), /bounded/);
  assert.doesNotThrow(() => assertExactMicrosecondTimestamp("2026-11-25 12:34:56.123456", "2026-11-25 12:34:56.123456"));
  assert.throws(() => assertExactMicrosecondTimestamp("2026-11-25 12:34:56.123000", "2026-11-25 12:34:56.123456"), /round-trip/);
});

test("timestamp metadata query uses a non-reserved alias and requires one six-digit record", () => {
  assert.match(TIMESTAMP_PRECISION_METADATA_SQL, /DATETIME_PRECISION AS datetime_precision/);
  assert.doesNotMatch(TIMESTAMP_PRECISION_METADATA_SQL, /DATETIME_PRECISION\s+(?:AS\s+)?precision\b/i);
  assert.equal(assertTimestampPrecisionMetadata([{ datetime_precision: "6" }]), 6);
  assert.throws(() => assertTimestampPrecisionMetadata([]), /exactly one record/);
  assert.throws(() => assertTimestampPrecisionMetadata([{ datetime_precision: 6 }, { datetime_precision: 6 }]), /exactly one record/);
  assert.throws(() => assertTimestampPrecisionMetadata([{ datetime_precision: 3 }]), /six-digit/);
  assert.throws(() => assertTimestampPrecisionMetadata([{ datetime_precision: null }]), /six-digit/);
});
