import { createSyntheticProviderServer } from "./lib/synthetic-provider-server.mjs";
import { createGoogleIdTokenVerifier } from "./lib/google-id-token-verifier.mjs";

const { server, config } = createSyntheticProviderServer({ verifyIdToken: createGoogleIdTokenVerifier() });

function shutdown(signal) {
  console.info(JSON.stringify({
    severity: "INFO",
    event: "synthetic_provider_shutdown_started",
    signal,
    timestamp: new Date().toISOString(),
  }));
  const timer = setTimeout(() => {
    console.error(JSON.stringify({
      severity: "ERROR",
      event: "synthetic_provider_shutdown_timeout",
      signal,
      timestamp: new Date().toISOString(),
    }));
    process.exit(1);
  }, 8_000);
  timer.unref();
  server.close((error) => {
    clearTimeout(timer);
    if (error) {
      console.error(JSON.stringify({
        severity: "ERROR",
        event: "synthetic_provider_shutdown_failed",
        signal,
        timestamp: new Date().toISOString(),
      }));
      process.exit(1);
    }
    console.info(JSON.stringify({
      severity: "INFO",
      event: "synthetic_provider_shutdown_complete",
      signal,
      timestamp: new Date().toISOString(),
    }));
    process.exit(0);
  });
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));

server.listen(config.port, config.host, () => {
  console.info(JSON.stringify({
    severity: "INFO",
    event: "synthetic_provider_started",
    host: config.host,
    port: config.port,
    timestamp: new Date().toISOString(),
  }));
});
