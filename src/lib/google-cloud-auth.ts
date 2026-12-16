import "server-only";
import { GoogleAuth } from "google-auth-library";
import type { SyntheticProviderPolicy } from "@/lib/football-synthetic-provider";

type TokenRecord = { token: string; expiresAtMs: number };
type FetchToken = (audience: string) => Promise<string>;

function tokenExpiry(token: string) {
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("Google ID token format is invalid");
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as { exp?: number };
  if (!Number.isFinite(payload.exp)) throw new Error("Google ID token expiry is missing");
  return Number(payload.exp) * 1000;
}

export function createGoogleIdTokenManager(fetchToken: FetchToken, now = () => Date.now()) {
  const cache = new Map<string, TokenRecord>();
  const refreshes = new Map<string, Promise<TokenRecord>>();
  return {
    async token(audience: string, timeoutMs = 4_000) {
      const cached = cache.get(audience);
      if (cached && cached.expiresAtMs - now() > 60_000) return cached.token;
      let refresh = refreshes.get(audience);
      if (!refresh) {
        refresh = (async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const timeout = new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("Google ID token acquisition timed out")), timeoutMs);
              timer.unref?.();
            });
            const token = await Promise.race([fetchToken(audience), timeout]);
            const record = { token, expiresAtMs: tokenExpiry(token) };
            if (record.expiresAtMs <= now()) throw new Error("Google ID token is expired");
            cache.set(audience, record);
            return record;
          } finally {
            if (timer) clearTimeout(timer);
            refreshes.delete(audience);
          }
        })();
        refreshes.set(audience, refresh);
      }
      return (await refresh).token;
    },
  };
}

const auth = new GoogleAuth();
const ambientManager = createGoogleIdTokenManager(async (audience) => {
  const client = await auth.getIdTokenClient(audience);
  return client.idTokenProvider.fetchIdToken(audience);
});

export async function providerRequestHeaders(apiKey: string, policy: SyntheticProviderPolicy | null, manager = ambientManager) {
  const headers: Record<string, string> = { "x-apisports-key": apiKey };
  if (policy?.environment === "hostinger") {
    const secret = process.env.HOSTINGER_SYNTHETIC_PROVIDER_SHARED_SECRET;
    if (!secret || secret.length < 32 || secret.length > 1024 || /[\u0000-\u001f\u007f]/.test(secret)) {
      throw new Error("Hostinger synthetic provider authentication is not configured safely");
    }
    headers["x-football-provider-auth"] = secret;
    return headers;
  }
  if (policy?.environment !== "google-development") return headers;
  const token = await manager.token(policy.origin);
  headers.Authorization = `Bearer ${token}`;
  headers["X-Serverless-Authorization"] = `Bearer ${token}`;
  const instanceId = process.env.APP_INSTANCE_ID?.trim();
  if (instanceId && /^[A-Za-z0-9._-]{1,64}$/.test(instanceId)) headers["x-football-instance-id"] = instanceId;
  return headers;
}
