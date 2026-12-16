import { Buffer } from "node:buffer";
import { createHash, timingSafeEqual } from "node:crypto";

export type StagingAuthEnvironment = Readonly<Record<string, string | undefined>>;

export type StagingAuthDecision =
  | { protected: false }
  | { protected: true; authorized: true }
  | { protected: true; authorized: false; reason: "configuration" | "https" | "credentials" };

function safeEqual(actual: string, expected: string): boolean {
  const actualDigest = createHash("sha256").update(actual, "utf8").digest();
  const expectedDigest = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(actualDigest, expectedDigest);
}

function parseBasicCredentials(header: string | null): { username: string; password: string } | null {
  const match = header?.match(/^Basic ([A-Za-z0-9+/]+={0,2})$/i);
  if (!match || match[1].length % 4 !== 0) return null;
  const encoded = match[1];

  try {
    const decodedBytes = Buffer.from(encoded, "base64");
    if (decodedBytes.toString("base64") !== encoded) return null;
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(decodedBytes);
    const separator = decoded.indexOf(":");
    if (separator < 1) return null;
    return { username: decoded.slice(0, separator), password: decoded.slice(separator + 1) };
  } catch {
    return null;
  }
}

export function evaluateStagingBasicAuth(
  authorization: string | null,
  isHttps: boolean,
  env: StagingAuthEnvironment,
): StagingAuthDecision {
  if (env.MARIADB_HOSTED_STAGING_AUTHORISED !== "true") return { protected: false };

  const username = env.STAGING_BASIC_AUTH_USERNAME;
  const password = env.STAGING_BASIC_AUTH_PASSWORD;
  if (
    !username || username !== username.trim() || username.length > 128 || username.includes(":")
    || password === undefined || password.length < 16 || password.length > 1024
    || /[\u0000-\u001f\u007f]/.test(username) || /[\u0000-\u001f\u007f]/.test(password)
  ) {
    return { protected: true, authorized: false, reason: "configuration" };
  }
  if (!isHttps) return { protected: true, authorized: false, reason: "https" };

  const supplied = parseBasicCredentials(authorization);
  if (!supplied) return { protected: true, authorized: false, reason: "credentials" };
  const authorized = safeEqual(supplied.username, username) && safeEqual(supplied.password, password);
  return authorized
    ? { protected: true, authorized: true }
    : { protected: true, authorized: false, reason: "credentials" };
}
