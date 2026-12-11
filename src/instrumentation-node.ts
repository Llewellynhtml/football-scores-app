import { closeMysqlPool } from "@/lib/database/mysql-pool";
import {
  createNodeShutdownHandler,
  markApplicationShuttingDown,
  markNodeLifecycleRegistered,
} from "@/lib/node-lifecycle";

export function registerNodeLifecycle() {
  if (!markNodeLifecycleRegistered()) return;
  const shutdown = createNodeShutdownHandler({
    closePool: closeMysqlPool,
    onStart: () => markApplicationShuttingDown(true),
  });
  process.once("SIGTERM", () => void shutdown("SIGTERM"));
  process.once("SIGINT", () => void shutdown("SIGINT"));
}
