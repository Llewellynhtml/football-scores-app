import { NextResponse, type NextRequest } from "next/server";
import { evaluateStagingBasicAuth } from "@/lib/staging-basic-auth";

const PRIVATE_RESPONSE_HEADERS = {
  "Cache-Control": "private, no-store, max-age=0",
  Pragma: "no-cache",
  Vary: "Authorization",
  "X-Robots-Tag": "noindex, nofollow, noarchive",
} as const;

function isHttps(request: NextRequest): boolean {
  if (request.nextUrl.protocol !== "https:") return false;
  try {
    const configured = new URL(process.env.SITE_URL ?? "");
    return configured.protocol === "https:" && request.nextUrl.host === configured.host;
  } catch {
    return false;
  }
}

function rejection(status: 401 | 426, requestId: string) {
  const headers = new Headers(PRIVATE_RESPONSE_HEADERS);
  headers.set("x-request-id", requestId);
  if (status === 401) headers.set("WWW-Authenticate", 'Basic realm="Football staging", charset="UTF-8"');
  return new NextResponse("Unauthorized", { status, headers });
}

export function proxy(request: NextRequest) {
  const requestHeaders = new Headers(request.headers);
  const supplied = requestHeaders.get("x-request-id");
  const requestId = supplied && /^[A-Za-z0-9._-]{1,64}$/.test(supplied) ? supplied : crypto.randomUUID();
  requestHeaders.set("x-request-id", requestId);

  const auth = evaluateStagingBasicAuth(requestHeaders.get("authorization"), isHttps(request), process.env);
  if (auth.protected && !auth.authorized) {
    return rejection(auth.reason === "https" ? 426 : 401, requestId);
  }
  if (auth.protected) requestHeaders.delete("authorization");

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("x-request-id", requestId);
  if (auth.protected) {
    for (const [name, value] of Object.entries(PRIVATE_RESPONSE_HEADERS)) response.headers.set(name, value);
  }
  return response;
}

export const config = { matcher: ["/:path*"] };
