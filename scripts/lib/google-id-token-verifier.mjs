import { OAuth2Client } from "google-auth-library";

const approvedIssuers = new Set(["https://accounts.google.com", "accounts.google.com"]);

export function createGoogleIdTokenVerifier(client = new OAuth2Client(), nowSeconds = () => Math.floor(Date.now() / 1000)) {
  return async function verifyGoogleIdToken(token, audience) {
    const ticket = await client.verifyIdToken({ idToken: token, audience });
    const payload = ticket.getPayload();
    if (!payload || !payload.sub || !approvedIssuers.has(payload.iss ?? "") || !payload.exp || payload.exp <= nowSeconds()) throw new Error("Google ID token claims are invalid");
    if (payload.aud !== audience || payload.email_verified !== true || !payload.email) throw new Error("Google ID token identity is invalid");
    return { sub: payload.sub, aud: payload.aud, iss: payload.iss, exp: payload.exp, email: payload.email, email_verified: true };
  };
}
