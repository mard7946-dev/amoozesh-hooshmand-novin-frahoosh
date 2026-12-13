import { pathToFileURL } from "node:url";

function decodeSegment(segment) {
  return JSON.parse(Buffer.from(segment, "base64url").toString("utf8"));
}

export function inspectAccessToken(token, { expectedIssuer, expectedSub, now = Math.floor(Date.now() / 1000) }) {
  if (typeof token !== "string" || token.length > 32_768) throw new Error("invalid_access_token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new Error("malformed_access_token");
  let header;
  let claims;
  try { header = decodeSegment(parts[0]); claims = decodeSegment(parts[1]); }
  catch { throw new Error("malformed_access_token"); }
  if (header.alg !== "RS256" || typeof header.kid !== "string" || !header.kid) {
    throw new Error("unsupported_access_token_header");
  }
  if (claims.iss !== expectedIssuer || claims.sub !== expectedSub) {
    throw new Error("unexpected_access_token_identity");
  }
  if (claims.role !== "authenticated") throw new Error("missing_authenticated_role");
  if (!Number.isFinite(claims.exp) || claims.exp <= now) throw new Error("expired_access_token");
  return Object.freeze({ issuer: claims.iss, subject: claims.sub, role: claims.role, expiresAt: claims.exp });
}

async function readProbe({ baseUrl, publishableKey, accessToken, fetchImpl = fetch }) {
  const endpoint = new URL("/rest/v1/frahoosh_identity_poc_probe", baseUrl);
  endpoint.searchParams.set("select", "id,owner_sub,marker");
  endpoint.searchParams.set("id", "eq.synthetic-primary");
  const response = await fetchImpl(endpoint, {
    method: "GET",
    headers: {
      apikey: publishableKey,
      Authorization: "Bearer " + accessToken,
      Accept: "application/json",
      "Cache-Control": "no-store",
    },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error("supabase_probe_http_" + response.status);
  const rows = await response.json();
  if (!Array.isArray(rows)) throw new Error("invalid_probe_response");
  return rows;
}

export async function verifyThirdPartyAuth({
  baseUrl, publishableKey, primaryToken, primarySub, secondaryToken, secondarySub,
  expectedIssuer, fetchImpl = fetch,
}) {
  if (!baseUrl || !publishableKey || !expectedIssuer || !primaryToken || !secondaryToken ||
      !primarySub || !secondarySub || primarySub === secondarySub) {
    throw new Error("missing_or_invalid_poc_configuration");
  }
  if (new URL(expectedIssuer).protocol !== "https:" || new URL(baseUrl).protocol !== "https:") {
    throw new Error("https_required");
  }
  inspectAccessToken(primaryToken, { expectedIssuer, expectedSub: primarySub });
  inspectAccessToken(secondaryToken, { expectedIssuer, expectedSub: secondarySub });
  const primaryRows = await readProbe({ baseUrl, publishableKey, accessToken: primaryToken, fetchImpl });
  if (primaryRows.length !== 1 || primaryRows[0].id !== "synthetic-primary" ||
      primaryRows[0].owner_sub !== primarySub || primaryRows[0].marker !== "frahoosh-oidc-poc") {
    throw new Error("primary_identity_or_rls_check_failed");
  }
  const secondaryRows = await readProbe({ baseUrl, publishableKey, accessToken: secondaryToken, fetchImpl });
  if (secondaryRows.length !== 0) throw new Error("cross_user_isolation_check_failed");
  return Object.freeze({ acceptedPrimaryIdentity: true, deniedCrossUserRead: true, issuer: expectedIssuer });
}

async function main() {
  await verifyThirdPartyAuth({
    baseUrl: process.env.SUPABASE_URL,
    publishableKey: process.env.SUPABASE_PUBLISHABLE_KEY,
    expectedIssuer: process.env.SUPABASE_POC_EXPECTED_ISSUER,
    primaryToken: process.env.SUPABASE_POC_PRIMARY_ACCESS_TOKEN,
    primarySub: process.env.SUPABASE_POC_PRIMARY_SUB,
    secondaryToken: process.env.SUPABASE_POC_SECONDARY_ACCESS_TOKEN,
    secondarySub: process.env.SUPABASE_POC_SECONDARY_SUB,
  });
  process.stdout.write("PASS: Supabase accepted synthetic identity #1.\n");
  process.stdout.write("PASS: synthetic identity #2 could not read identity #1's row.\n");
  process.stdout.write("PASS: issuer-scoped RLS and cross-user isolation checks completed.\n");
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch(error => {
    process.stderr.write("FAIL: " + error.message + "\n");
    process.exitCode = 1;
  });
}
