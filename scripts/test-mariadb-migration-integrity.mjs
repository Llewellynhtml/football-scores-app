import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import mysql from "mysql2/promise";
import { requireIsolatedLocalMariaDb } from "./lib/mariadb-local-guard.mjs";
import { migrationPlanIdentities, resolveMigrationPlan } from "./lib/sql-migration-plan.mjs";

const expected = requireIsolatedLocalMariaDb("migration integrity test");
if (process.env.GITHUB_ACTIONS !== "true" || expected.database !== "football_scores_test_ci") {
  throw new Error("Migration history tampering is restricted to the disposable GitHub Actions database");
}
const plan = await resolveMigrationPlan(expected.engine);

function runMigration() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ["scripts/mariadb-migrate.mjs"], {
      cwd: process.cwd(), env: process.env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
    });
    let output = "";
    child.stdout.on("data", (chunk) => { output += chunk; });
    child.stderr.on("data", (chunk) => { output += chunk; });
    const timeout = setTimeout(() => child.kill("SIGTERM"), 30_000);
    child.on("close", (code) => { clearTimeout(timeout); resolve({ code, output }); });
  });
}

const connection = await mysql.createConnection({
  host: expected.host, port: Number(process.env.MYSQL_PORT ?? 3306), database: expected.database,
  user: process.env.MYSQL_USER, password: process.env.MYSQL_PASSWORD, timezone: "Z", connectTimeout: 5000,
});
let original = [];
async function restoreHistory() {
  await connection.execute("DELETE FROM schema_migrations");
  for (const record of original) {
    await connection.execute(
      "INSERT INTO schema_migrations(version,checksum_sha256,applied_at) VALUES(?,?,?)",
      [record.version, record.checksum_sha256, record.applied_at],
    );
  }
}
async function expectRejected(pattern, message) {
  const result = await runMigration();
  assert.notEqual(result.code, 0, message);
  assert.match(result.output, pattern);
  await restoreHistory();
}

try {
  const unchanged = await runMigration();
  assert.equal(unchanged.code, 0, unchanged.output);
  for (const migration of plan) assert.match(unchanged.output, new RegExp(`unchanged ${migration.identity.replaceAll(".", "\\.")}`));
  const [rows] = await connection.execute("SELECT version,checksum_sha256,applied_at FROM schema_migrations ORDER BY version");
  original = rows;
  assert.deepEqual(rows.map(({ version, checksum_sha256 }) => ({ version, checksum_sha256 })), plan.map(({ identity, checksum }) => ({ version: identity, checksum_sha256: checksum })));

  await connection.execute("UPDATE schema_migrations SET checksum_sha256=? WHERE version=?", ["0".repeat(64), plan[0].identity]);
  await expectRejected(/Applied migration checksum changed/, "Tampered baseline checksum was accepted");
  await connection.execute("UPDATE schema_migrations SET checksum_sha256=? WHERE version=?", ["1".repeat(64), plan[1].identity]);
  await expectRejected(/Applied migration checksum changed/, "Tampered shared migration checksum was accepted");
  await connection.execute("UPDATE schema_migrations SET version=? WHERE version=?", ["999_unknown.sql", plan[2].identity]);
  await expectRejected(/unknown versions/, "Unknown migration identity was accepted");
  const otherBaseline = expected.engine === "mysql" ? "001_schema_migrations.sql" : "001_schema_migrations.mysql.sql";
  await connection.execute("UPDATE schema_migrations SET version=? WHERE version=?", [otherBaseline, plan[0].identity]);
  await expectRejected(/unknown versions/, "Mixed-engine baseline history was accepted");
  await connection.execute("DELETE FROM schema_migrations WHERE version=?", [plan[1].identity]);
  await expectRejected(/ordered prefix/, "Out-of-order migration history was accepted");
  await connection.execute("DELETE FROM schema_migrations WHERE version IN (?,?)", [plan[1].identity, plan[2].identity]);
  await expectRejected(/schema state does not match/, "Invalid partial schema state was accepted");
  const [preserved] = await connection.execute("SELECT version,checksum_sha256 FROM schema_migrations ORDER BY version");
  assert.deepEqual(preserved, original.map(({ version, checksum_sha256 }) => ({ version, checksum_sha256 })));

  assert.deepEqual(migrationPlanIdentities(plan), original.map(({ version }) => version));
  console.log(`${expected.engine} migration re-execution, exact history, checksum, lineage and ordering rejection passed`);
} finally {
  if (original.length) await restoreHistory();
  await connection.end();
}
