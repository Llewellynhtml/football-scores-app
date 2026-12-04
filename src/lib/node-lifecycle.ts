import { structuredLog } from "@/lib/structured-log";

type LifecycleGlobal = typeof globalThis & {
  __footballNodeLifecycleRegistered?: boolean;
  __footballNodeShuttingDown?: boolean;
};

const lifecycleGlobal = globalThis as LifecycleGlobal;

export function isApplicationShuttingDown(): boolean {
  return lifecycleGlobal.__footballNodeShuttingDown === true;
}

export function markApplicationShuttingDown(value: boolean) {
  lifecycleGlobal.__footballNodeShuttingDown = value;
}

export function markNodeLifecycleRegistered(): boolean {
  if (lifecycleGlobal.__footballNodeLifecycleRegistered) return false;
  lifecycleGlobal.__footballNodeLifecycleRegistered = true;
  return true;
}

export function createNodeShutdownHandler(options: {
  closePool: () => Promise<void>;
  exit?: (code: number) => void;
  log?: typeof structuredLog;
  timeoutMs?: number;
  onStart?: () => void;
}) {
  const exit = options.exit ?? ((code: number) => process.exit(code));
  const log = options.log ?? structuredLog;
  const timeoutMs = options.timeoutMs ?? 8_000;
  let closing = false;

  return async function shutdown(signal: string) {
    if (closing) return;
    closing = true;
    options.onStart?.();
    log("info", "application_shutdown_started", { signal });
    let timedOut = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      log("error", "application_shutdown_timeout", { signal, timeoutMs });
      exit(1);
    }, timeoutMs);
    timeout.unref?.();
    try {
      await options.closePool();
      if (timedOut) return;
      log("info", "application_shutdown_complete", { signal });
      exit(0);
    } catch {
      if (timedOut) return;
      log("error", "application_shutdown_failed", { signal });
      exit(1);
    } finally {
      clearTimeout(timeout);
    }
  };
}
