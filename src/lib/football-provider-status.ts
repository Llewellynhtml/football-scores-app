import "server-only";
import { parseProviderEnvelope } from "@/lib/football-provider-contract";
import { syntheticProviderPolicy, verifySyntheticDispatch, verifySyntheticResponse } from "@/lib/football-synthetic-provider";
import { providerRequestHeaders } from "@/lib/google-cloud-auth";

type StatusResponse = {
  subscription: { plan?: unknown; active?: unknown; end?: unknown };
  requests: { current?: unknown; limit_day?: unknown };
};

function validStatus(value: unknown): value is StatusResponse {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return typeof item.subscription === "object" && item.subscription !== null
    && typeof item.requests === "object" && item.requests !== null;
}

export async function reconcileProviderStatus(options: {
  env?: NodeJS.ProcessEnv;
  fetchImpl?: typeof fetch;
  tokenManager?: Parameters<typeof providerRequestHeaders>[2];
} = {}) {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const key = env.API_FOOTBALL_KEY ?? env.API_SPORTS_KEY;
  if (!key) throw new Error("API-Football is not configured");
  const base = env.API_FOOTBALL_BASE_URL ?? "https://v3.football.api-sports.io";
  const url = new URL("/status", base);
  const policy = syntheticProviderPolicy(env);
  verifySyntheticDispatch(url, key, policy);
  const headers = await providerRequestHeaders(key, policy, options.tokenManager);
  const response = await fetchImpl(url, {
    headers, cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(8000),
  });
  verifySyntheticResponse(response, policy);
  if (!response.ok) throw new Error(`Provider status unavailable (${response.status})`);
  const envelope = parseProviderEnvelope(await response.json(), validStatus);
  const subscription = envelope.response.subscription;
  const requests = envelope.response.requests;
  return {
    available: true,
    plan: typeof subscription.plan === "string" ? subscription.plan : null,
    active: typeof subscription.active === "boolean" ? subscription.active : null,
    subscriptionEndsAt: typeof subscription.end === "string" ? subscription.end : null,
    requestsCurrent: Number.isInteger(requests.current) ? Number(requests.current) : null,
    requestsDailyLimit: Number.isInteger(requests.limit_day) ? Number(requests.limit_day) : null,
    checkedAt: new Date().toISOString(),
  };
}
