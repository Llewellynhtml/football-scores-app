export type SqlDatabaseEngine = "mariadb" | "mysql";
export type MysqlConnectionMode = "tcp" | "cloudsql-unix";

export function sqlDatabaseEngine(
  environment: NodeJS.ProcessEnv = process.env,
): SqlDatabaseEngine {
  const value = (environment.SQL_DATABASE_ENGINE ?? "mariadb")
    .trim()
    .toLowerCase();
  if (value !== "mariadb" && value !== "mysql")
    throw new Error("SQL_DATABASE_ENGINE must be mariadb or mysql");
  return value;
}
export function mysqlConnectionMode(
  environment: NodeJS.ProcessEnv = process.env,
): MysqlConnectionMode {
  const value = (environment.MYSQL_CONNECTION_MODE ?? "tcp")
    .trim()
    .toLowerCase();
  if (value !== "tcp" && value !== "cloudsql-unix")
    throw new Error("MYSQL_CONNECTION_MODE must be tcp or cloudsql-unix");
  return value;
}

export function validateMysqlConnectionSettings(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const mode = mysqlConnectionMode(environment);
  const host = environment.MYSQL_HOST?.trim();
  const instanceConnectionName = environment.INSTANCE_CONNECTION_NAME?.trim();
  const socketPath = environment.INSTANCE_UNIX_SOCKET?.trim();
  if (mode === "tcp") {
    if (!host) throw new Error("MYSQL_HOST is required for TCP connections");
    if (socketPath || instanceConnectionName)
      throw new Error(
        "Cloud SQL socket settings cannot be combined with TCP mode",
      );
    const loopback = new Set(["127.0.0.1", "localhost", "::1"]);
    if (!loopback.has(host.toLowerCase()) && !environment.MYSQL_SSL_CA?.trim())
      throw new Error(
        "Remote TCP connections require MYSQL_SSL_CA certificate verification",
      );
  } else {
    if (host || environment.MYSQL_PORT)
      throw new Error(
        "MYSQL_HOST and MYSQL_PORT cannot be used with cloudsql-unix mode",
      );
    if (
      !instanceConnectionName ||
      instanceConnectionName.length > 85 ||
      !/^[a-z][a-z0-9-]{4,28}[a-z0-9]:[a-z0-9-]+:[a-z][a-z0-9-]{0,96}$/i.test(
        instanceConnectionName,
      )
    )
      throw new Error(
        "INSTANCE_CONNECTION_NAME must be PROJECT:REGION:INSTANCE and no more than 85 characters",
      );
    if (socketPath !== `/cloudsql/${instanceConnectionName}`)
      throw new Error(
        "INSTANCE_UNIX_SOCKET must exactly match /cloudsql/INSTANCE_CONNECTION_NAME",
      );
  }
  return { mode, host, instanceConnectionName, socketPath };
}

export function assertServerEngine(
  engine: SqlDatabaseEngine,
  version: string,
  versionComment: string,
) {
  const identity = `${version} ${versionComment}`;
  const mariaDb = /mariadb/i.test(identity);
  if (engine === "mariadb" && (!mariaDb || !/^11\.8\./.test(version))) {
    throw new Error(
      `Configured MariaDB 11.8 but connected server identity is unsupported: ${identity}`,
    );
  }
  if (engine === "mysql" && (mariaDb || !/^8\.4\./.test(version))) {
    throw new Error(
      `Configured MySQL 8.4 but connected server identity is unsupported: ${identity}`,
    );
  }
}

export function sessionProfile(
  engine: SqlDatabaseEngine,
  lockWaitTimeout: number,
) {
  return {
    sqlMode:
      engine === "mariadb"
        ? "STRICT_TRANS_TABLES,NO_AUTO_CREATE_USER,NO_ENGINE_SUBSTITUTION"
        : "STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION",
    lockWaitTimeout,
    setInnoDbStrictMode: engine === "mariadb",
  };
}

// Engine-specific behavior remains explicit; never infer or fall back at runtime.
