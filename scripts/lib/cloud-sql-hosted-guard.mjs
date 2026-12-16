import { createHash } from "node:crypto";

const resourcePattern = /^[a-z][a-z0-9-]{4,28}[a-z0-9]:[a-z0-9-]+:[a-z][a-z0-9-]{0,96}$/i;
const serviceAccountPattern = /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/i;
const forbiddenMigrationUsers = new Set(["root", "admin", "mysql", "cloudsqlsuperuser"]);

export function hashResourceIdentity(value) {
  return createHash("sha256").update(String(value ?? "")).digest("hex").slice(0, 12);
}

export function requireApprovedCloudSqlMigration(env = process.env) {
  if (env.CLOUD_SQL_HOSTED_DEVELOPMENT_AUTHORISED !== "true") {
    throw new Error("Hosted development migration authorization is required");
  }
  if (env.MARIADB_ISOLATED_DATABASE === "true" || env.MARIADB_HOSTED_STAGING_AUTHORISED === "true") {
    throw new Error("Conflicting local or Hostinger migration authorization flags are forbidden");
  }
  if (env.MYSQL_HOST?.trim() || env.MYSQL_PORT?.trim()) {
    throw new Error("TCP MYSQL_HOST and MYSQL_PORT settings are forbidden for hosted Cloud SQL migrations");
  }
  if (
    env.SUPABASE_URL?.trim() ||
    env.NEXT_PUBLIC_SUPABASE_URL?.trim() ||
    env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    env.SUPABASE_SECRET_KEY?.trim()
  ) {
    throw new Error("Supabase configuration must not be present during hosted Cloud SQL migrations");
  }

  const project = env.GOOGLE_CLOUD_PROJECT?.trim();
  const approvedProject = env.CLOUD_SQL_APPROVED_PROJECT?.trim();
  const instance = env.INSTANCE_CONNECTION_NAME?.trim();
  const approvedInstance = env.CLOUD_SQL_APPROVED_INSTANCE?.trim();
  const database = env.MYSQL_DATABASE?.trim();
  const approvedDatabase = env.CLOUD_SQL_APPROVED_DATABASE?.trim();
  const job = env.CLOUD_RUN_JOB?.trim();
  const approvedJob = env.CLOUD_SQL_APPROVED_MIGRATION_JOB?.trim();

  if (
    !project || project !== approvedProject ||
    !instance || instance !== approvedInstance ||
    !database || database !== approvedDatabase ||
    !job || job !== approvedJob
  ) {
    throw new Error("Cloud SQL migration resource identity is not approved");
  }
  if (instance.length > 85 || !resourcePattern.test(instance) || !instance.startsWith(`${project}:`)) {
    throw new Error("Cloud SQL instance identity is invalid");
  }
  if (env.MYSQL_CONNECTION_MODE !== "cloudsql-unix" || env.INSTANCE_UNIX_SOCKET !== `/cloudsql/${instance}`) {
    throw new Error("Hosted migration requires the exact Cloud SQL Unix socket");
  }
  if (env.DATABASE_PROVIDER !== "mysql" || env.SQL_DATABASE_ENGINE !== "mysql") {
    throw new Error("Hosted migration requires the explicit MySQL provider and engine");
  }
  if (!/^football_scores_dev_[a-z0-9_]+$/i.test(database)) {
    throw new Error("Hosted migration database must use the isolated football_scores_dev_* namespace");
  }
  if (env.CLOUD_RUN_TASK_COUNT !== undefined && env.CLOUD_RUN_TASK_COUNT.trim() !== "1") {
    throw new Error("Hosted migration job must run with task count 1");
  }
  if (env.CLOUD_RUN_TASK_INDEX !== undefined && env.CLOUD_RUN_TASK_INDEX.trim() !== "0") {
    throw new Error("Hosted migration job must run only as task index 0");
  }

  const runtimeSa = env.CLOUD_SQL_MIGRATION_SERVICE_ACCOUNT?.trim();
  const approvedSa = env.CLOUD_SQL_APPROVED_MIGRATION_SERVICE_ACCOUNT?.trim();
  if (!runtimeSa || !approvedSa || runtimeSa !== approvedSa || !serviceAccountPattern.test(runtimeSa)) {
    throw new Error("Hosted migration runtime service account identity is not approved");
  }

  const mysqlUser = env.MYSQL_USER?.trim();
  const expectedUser = env.CLOUD_SQL_EXPECTED_MIGRATION_USER?.trim();
  const password = env.MYSQL_PASSWORD;
  if (!mysqlUser || !password || !expectedUser) {
    throw new Error("Dedicated migration credentials and expected user are required");
  }
  if (mysqlUser !== expectedUser) {
    throw new Error("Configured migration user does not match expected migration user");
  }
  if (forbiddenMigrationUsers.has(expectedUser.toLowerCase())) {
    throw new Error("Privileged superuser accounts are forbidden for hosted migrations");
  }

  const rawTimeout = env.CLOUD_SQL_MIGRATION_TIMEOUT_MS ?? "300000";
  if (!/^\d+$/.test(String(rawTimeout).trim())) {
    throw new Error("Migration timeout must be between 10000 and 900000 milliseconds");
  }
  const timeoutMs = Number(rawTimeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 10000 || timeoutMs > 900000) {
    throw new Error("Migration timeout must be between 10000 and 900000 milliseconds");
  }

  return {
    project,
    projectHash: hashResourceIdentity(project),
    instance,
    instanceHash: hashResourceIdentity(instance),
    socketPath: env.INSTANCE_UNIX_SOCKET,
    database,
    job,
    serviceAccount: runtimeSa,
    timeoutMs,
    expectedUser,
  };
}

export function verifyMigrationWorkloadIdentity(target, identity) {
  if (!identity || identity.serviceAccount !== target.serviceAccount) throw new Error("Authenticated migration workload identity is not approved");
}

export function verifyCloudSqlDatabaseIdentity(target, row) {
  if (row?.selected_database !== target.database) {
    throw new Error("Selected Cloud SQL database identity is not approved");
  }
  if (!/^8\.4\./.test(String(row?.version ?? "")) || /mariadb/i.test(`${row?.version ?? ""} ${row?.version_comment ?? ""}`)) {
    throw new Error("Hosted migration requires MySQL 8.4");
  }
  const authenticated = String(row?.authenticated_user ?? "").split("@")[0];
  if (authenticated !== target.expectedUser) {
    throw new Error("Authenticated migration user identity is not approved");
  }
}

export function verifyCloudSqlMigrationSession(session) {
  if (
    session?.time_zone !== "+00:00" ||
    !/READ-COMMITTED/i.test(String(session?.isolation_level ?? "")) ||
    !/(^|,)STRICT_TRANS_TABLES(,|$)/.test(String(session?.sql_mode ?? "")) ||
    Number(session?.lock_wait) !== 5
  ) {
    throw new Error("Cloud SQL migration session settings could not be verified");
  }
}
