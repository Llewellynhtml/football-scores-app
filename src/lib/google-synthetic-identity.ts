export type GoogleIdentityClaims = { aud?: string; email?: string; email_verified?: boolean };

export function verifySyntheticInvokerClaims(claims: GoogleIdentityClaims, expectedAudience: string, expectedServiceAccount: string) {
  if (!expectedAudience.startsWith("https://") || new URL(expectedAudience).origin !== expectedAudience) throw new Error("Synthetic token audience configuration is invalid");
  if (claims.aud !== expectedAudience) throw new Error("Synthetic invocation token audience is invalid");
  if (claims.email !== expectedServiceAccount || claims.email_verified !== true) throw new Error("Synthetic invocation service identity is invalid");
  return { audience: claims.aud, serviceAccount: claims.email };
}
