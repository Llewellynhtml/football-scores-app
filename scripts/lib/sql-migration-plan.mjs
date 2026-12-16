import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { migrationChecksum } from "./mariadb-migrations.mjs";

const registrations = Object.freeze({
  mariadb: Object.freeze([
    ["001_schema_migrations.sql", "mariadb/migrations/001_schema_migrations.sql"],
    ["002_cache_and_quota.sql", "mariadb/migrations/002_cache_and_quota.sql"],
    ["003_maintenance.sql", "mariadb/migrations/003_maintenance.sql"],
  ]),
  mysql: Object.freeze([
    ["001_schema_migrations.mysql.sql", "mysql/migrations/001_schema_migrations.mysql.sql"],
    ["002_cache_and_quota.sql", "mariadb/migrations/002_cache_and_quota.sql"],
    ["003_maintenance.sql", "mariadb/migrations/003_maintenance.sql"],
  ]),
});

export async function resolveMigrationPlan(engine) {
  const registered = registrations[engine];
  if (!registered) throw new Error(`Unsupported SQL migration engine: ${engine}`);
  const identities = registered.map(([identity]) => identity);
  assertUniqueMigrationIdentities(identities, engine);
  const plan = await Promise.all(registered.map(async ([identity, relativePath], order) => {
    const path = resolve(relativePath);
    const sql = await readFile(path, "utf8");
    return Object.freeze({ identity, relativePath, path, sql, checksum: migrationChecksum(sql), order });
  }));
  return Object.freeze(plan);
}

export function assertUniqueMigrationIdentities(identities, engine = "requested") {
  if (new Set(identities).size !== identities.length) throw new Error(`Duplicate migration identity in ${engine} plan`);
}

export function assertServerMatchesMigrationEngine(engine, version, comment = "") {
  const identity = `${version} ${comment}`;
  if (engine === "mariadb" && (!/^11\.8\./.test(version) || !/MariaDB/i.test(identity))) {
    throw new Error(`Migration engine mismatch: expected MariaDB 11.8, received ${identity}`);
  }
  if (engine === "mysql" && (!/^8\.4\./.test(version) || /MariaDB/i.test(identity))) {
    throw new Error(`Migration engine mismatch: expected MySQL 8.4, received ${identity}`);
  }
  if (engine !== "mariadb" && engine !== "mysql") throw new Error(`Unsupported SQL migration engine: ${engine}`);
}

export function migrationPlanIdentities(plan) {
  return plan.map(({ identity }) => identity);
}
