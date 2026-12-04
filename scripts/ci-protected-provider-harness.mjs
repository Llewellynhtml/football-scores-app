import http from "node:http";
import https from "node:https";
import { generateKeyPairSync, sign } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createSyntheticProviderServer } from "./lib/synthetic-provider-server.mjs";
import { OAuth2Client } from "google-auth-library";

const metadataOnly = process.env.CI_METADATA_ONLY === "true";
const metadataMode = (process.env.CI_METADATA_MODE ?? "ok").trim();
const metadataEmail = process.env.CI_METADATA_SERVICE_ACCOUNT ?? process.env.SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA;
const metadataHost = (process.env.CI_METADATA_HOST ?? "127.0.0.1").trim() || "127.0.0.1";
const metadataPort = Number(process.env.CI_METADATA_PORT ?? 8085);
if (!Number.isInteger(metadataPort) || metadataPort < 1 || metadataPort > 65535) {
  throw new Error("CI_METADATA_PORT must be a valid TCP port");
}

const audience = process.env.SYNTHETIC_PROVIDER_EXPECTED_AUDIENCE;
const appEmail = process.env.SYNTHETIC_PROVIDER_ALLOWED_CALLER_SA;
const adminEmail = process.env.SYNTHETIC_PROVIDER_ALLOWED_TEST_SA;
const adminTokenFile = process.env.CI_ADMIN_TOKEN_FILE;
const tokenFixtureDir = process.env.CI_TOKEN_FIXTURE_DIR;

if (!metadataOnly && (!audience || !appEmail || !adminEmail || !adminTokenFile || !process.env.CI_TLS_CERT || !process.env.CI_TLS_KEY)) {
  throw new Error("CI protected-provider harness configuration is incomplete");
}
if (!metadataEmail) {
  throw new Error("CI metadata service account email is required");
}

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicCertificate = publicKey.export({ type: "spki", format: "pem" });
const now = () => Math.floor(Date.now() / 1000);

function issue(email, targetAudience = audience ?? "https://synthetic.example.test", overrides = {}) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", kid: "ci-key", typ: "JWT" });
  const payload = encode({
    iss: "https://accounts.google.com",
    aud: targetAudience,
    sub: `ci:${email}`,
    email,
    email_verified: true,
    iat: now() - 1,
    exp: now() + 600,
    ...overrides,
  });
  const input = `${header}.${payload}`;
  return `${input}.${sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url")}`;
}

const metadata = http.createServer((request, response) => {
  const url = new URL(request.url ?? "/", "http://metadata.google.internal");
  if (url.pathname === "/__metadata_health") {
    response.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
    response.end(JSON.stringify({ ok: true, mode: metadataMode }));
    return;
  }
  if (request.headers["metadata-flavor"] !== "Google") {
    response.writeHead(403);
    response.end();
    return;
  }
  if (metadataMode === "error") {
    response.writeHead(500, { "Metadata-Flavor": "Google" });
    response.end("simulated metadata error");
    return;
  }
  if (metadataMode === "missing-flavor") {
    response.writeHead(200);
    response.end(metadataEmail);
    return;
  }
  response.setHeader("Metadata-Flavor", "Google");
  if (url.pathname.endsWith("/identity")) {
    response.end(issue(metadataEmail, url.searchParams.get("audience") ?? audience));
    return;
  }
  if (url.pathname.endsWith("/email")) {
    response.end(metadataEmail);
    return;
  }
  if (url.pathname.includes("/service-accounts/default/")) {
    response.end(JSON.stringify({ email: metadataEmail, scopes: ["https://www.googleapis.com/auth/cloud-platform"] }));
    return;
  }
  response.end("ci-metadata");
});

let provider = null;
const listeners = [new Promise((resolve) => metadata.listen(metadataPort, metadataHost, resolve))];

if (!metadataOnly) {
  const cryptoClient = new OAuth2Client();
  const verifyIdToken = async (token, expectedAudience) => {
    const ticket = await cryptoClient.verifySignedJwtWithCertsAsync(
      token,
      { "ci-key": publicCertificate },
      expectedAudience,
      ["https://accounts.google.com", "accounts.google.com"],
    );
    return typeof ticket.getPayload === "function" ? ticket.getPayload() : ticket;
  };
  const tls = { cert: await readFile(process.env.CI_TLS_CERT), key: await readFile(process.env.CI_TLS_KEY) };
  ({ server: provider } = createSyntheticProviderServer({
    verifyIdToken,
    serverFactory: (handler) => https.createServer(tls, handler),
  }));

  await writeFile(adminTokenFile, issue(adminEmail), { encoding: "utf8", mode: 0o600 });
  if (tokenFixtureDir) {
    const fixtures = {
      "app.token": issue(appEmail),
      "wrong-audience.token": issue(appEmail, "https://wrong.example.test"),
      "wrong-issuer.token": issue(appEmail, audience, { iss: "https://evil.example.test" }),
      "expired.token": issue(appEmail, audience, { exp: now() - 10 }),
      "unauthorized.token": issue("other@football-scores-dev.iam.gserviceaccount.com"),
    };
    for (const [name, value] of Object.entries(fixtures)) {
      await writeFile(`${tokenFixtureDir}/${name}`, value, { encoding: "utf8", mode: 0o600 });
    }
    await writeFile(`${tokenFixtureDir}/invalid-signature.token`, `${fixtures["app.token"].slice(0, -2)}xx`, { encoding: "utf8", mode: 0o600 });
  }
  listeners.push(new Promise((resolve) => provider.listen(4443, "127.0.0.1", resolve)));
}

await Promise.all(listeners);
console.info(JSON.stringify({
  event: metadataOnly ? "ci_metadata_emulator_ready" : "ci_protected_provider_ready",
  metadataHost,
  metadataPort,
  metadataMode,
}));

const shutdown = () => {
  const closers = [new Promise((resolve) => metadata.close(() => resolve()))];
  if (provider) closers.push(new Promise((resolve) => provider.close(() => resolve())));
  Promise.all(closers).finally(() => process.exit(0));
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
