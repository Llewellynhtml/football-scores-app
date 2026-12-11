import { NextResponse } from "next/server";
import { acquireMysqlConnection, markMysqlConnectionReleased } from "@/lib/database/mysql-pool";
import { databaseProvider, persistentDatabaseConfigured } from "@/lib/database";
import { isApplicationShuttingDown } from "@/lib/node-lifecycle";

export const dynamic = "force-dynamic";

const READINESS_QUERY_TIMEOUT_MS = 3_000;
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

export async function GET() {
  if (isApplicationShuttingDown()) {
    return NextResponse.json(
      { ok: false, dependency: "database", status: "unavailable" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  let configured = false;
  let provider: string;
  try {
    provider = databaseProvider();
    configured = persistentDatabaseConfigured();
  } catch {
    return NextResponse.json(
      { ok: false, dependency: "database", status: "not-configured" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  if (!configured) {
    return NextResponse.json(
      { ok: false, dependency: "database", status: "not-configured" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  }

  if (provider !== "mysql") {
    return NextResponse.json(
      { ok: true, dependency: "database", status: "configured" },
      { headers: NO_STORE_HEADERS },
    );
  }

  let connection;
  let failed = false;
  try {
    connection = await acquireMysqlConnection();
    await connection.query({ sql: "SELECT 1", timeout: READINESS_QUERY_TIMEOUT_MS });
    return NextResponse.json(
      { ok: true, dependency: "database", status: "ready" },
      { headers: NO_STORE_HEADERS },
    );
  } catch {
    failed = true;
    return NextResponse.json(
      { ok: false, dependency: "database", status: "unavailable" },
      { status: 503, headers: NO_STORE_HEADERS },
    );
  } finally {
    if (connection) {
      if (failed) connection.destroy();
      else connection.release();
      markMysqlConnectionReleased();
    }
  }
}
