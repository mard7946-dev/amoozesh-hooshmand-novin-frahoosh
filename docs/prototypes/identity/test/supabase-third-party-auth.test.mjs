import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import { inspectAccessToken, verifyThirdPartyAuth } from "../scripts/verify-supabase-third-party-auth.mjs";

const issuer = "https://login.example.invalid/realms/frahoosh-poc";
const now = Math.floor(Date.now() / 1000);
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
function token(sub, patch = {}) {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const header = encode({ alg: "RS256", kid: "poc-key-1", typ: "JWT" });
  const claims = encode({ iss: issuer, sub, role: "authenticated", iat: now, exp: now + 300, ...patch });
  const input = header + "." + claims;
  return input + "." + sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
}

test("checks expected issuer, subject, role and expiry before sending tokens", () => {
  assert.equal(inspectAccessToken(token("synthetic-1"), {
    expectedIssuer: issuer, expectedSub: "synthetic-1", now,
  }).role, "authenticated");
  assert.throws(() => inspectAccessToken(token("synthetic-1"), {
    expectedIssuer: "https://wrong.example", expectedSub: "synthetic-1", now,
  }), /unexpected_access_token_identity/);
  assert.throws(() => inspectAccessToken(token("synthetic-1", { role: "anon" }), {
    expectedIssuer: issuer, expectedSub: "synthetic-1", now,
  }), /missing_authenticated_role/);
  assert.throws(() => inspectAccessToken(token("synthetic-1", { exp: now - 1 }), {
    expectedIssuer: issuer, expectedSub: "synthetic-1", now,
  }), /expired_access_token/);
});

test("rejects tokens without RS256 kid metadata", () => {
  const parts = token("synthetic-1").split(".");
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  assert.throws(() => inspectAccessToken([header, parts[1], parts[2]].join("."), {
    expectedIssuer: issuer, expectedSub: "synthetic-1", now,
  }), /unsupported_access_token_header/);
});

test("proves primary identity access and blocks a second synthetic subject", async () => {
  const primary = token("synthetic-1");
  const secondary = token("synthetic-2");
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push(String(url));
    const isSecondary = options.headers.Authorization === "Bearer " + secondary;
    return new Response(JSON.stringify(isSecondary ? [] : [{
      id: "synthetic-primary", owner_sub: "synthetic-1", marker: "frahoosh-oidc-poc",
    }]), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  const result = await verifyThirdPartyAuth({
    baseUrl: "https://staging.example.invalid", publishableKey: "sb_publishable_poc",
    expectedIssuer: issuer, primaryToken: primary, primarySub: "synthetic-1",
    secondaryToken: secondary, secondarySub: "synthetic-2", fetchImpl,
  });
  assert.equal(result.acceptedPrimaryIdentity, true);
  assert.equal(result.deniedCrossUserRead, true);
  assert.equal(calls.length, 2);
});

test("fails closed when the second identity can read the first user's row", async () => {
  await assert.rejects(() => verifyThirdPartyAuth({
    baseUrl: "https://staging.example.invalid", publishableKey: "sb_publishable_poc",
    expectedIssuer: issuer, primaryToken: token("synthetic-1"), primarySub: "synthetic-1",
    secondaryToken: token("synthetic-2"), secondarySub: "synthetic-2",
    fetchImpl: async () => new Response(JSON.stringify([{
      id: "synthetic-primary", owner_sub: "synthetic-1", marker: "frahoosh-oidc-poc",
    }]), { status: 200 }),
  }), /cross_user_isolation_check_failed/);
});

test("rejects non-HTTPS endpoints", async () => {
  await assert.rejects(() => verifyThirdPartyAuth({
    baseUrl: "http://staging.example.invalid", publishableKey: "sb_publishable_poc",
    expectedIssuer: issuer, primaryToken: token("synthetic-1"), primarySub: "synthetic-1",
    secondaryToken: token("synthetic-2"), secondarySub: "synthetic-2",
  }), /https_required/);
});
