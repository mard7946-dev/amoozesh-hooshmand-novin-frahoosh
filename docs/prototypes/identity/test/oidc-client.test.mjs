import test from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createPkceTransaction, validateIdToken } from "../src/oidc-client.mjs";

const issuer = "http://idp.localtest.me:8080/realms/frahoosh-poc";
const audience = "frahoosh-poc-web";
const now = Math.floor(Date.now() / 1000);
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const jwk = { ...publicKey.export({ format: "jwk" }), kid: "poc-key-1", use: "sig", alg: "RS256" };
const jwks = { keys: [jwk] };

function makeToken(patch = {}, headerPatch = {}) {
  const header = { alg: "RS256", typ: "JWT", kid: "poc-key-1", ...headerPatch };
  const claims = {
    iss: issuer, aud: audience, sub: "synthetic-user-001",
    preferred_username: "frahoosh-poc-student", nonce: "expected-nonce",
    iat: now, exp: now + 300, ...patch,
  };
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const input = encode(header) + "." + encode(claims);
  return input + "." + sign("RSA-SHA256", Buffer.from(input), privateKey).toString("base64url");
}

test("creates independent state, nonce and S256 PKCE values", () => {
  const first = createPkceTransaction();
  const second = createPkceTransaction();
  assert.equal(first.challengeMethod, "S256");
  assert.equal(first.challenge, createHash("sha256").update(first.verifier).digest("base64url"));
  assert.ok(first.state.length >= 40 && first.nonce.length >= 40);
  assert.notEqual(first.state, second.state);
  assert.notEqual(first.nonce, second.nonce);
  assert.notEqual(first.verifier, second.verifier);
});

test("accepts a correctly signed token with expected issuer, audience and nonce", () => {
  const result = validateIdToken(makeToken(), { issuer, audience, nonce: "expected-nonce", jwks, now });
  assert.equal(result.sub, "synthetic-user-001");
  assert.equal(result.username, "frahoosh-poc-student");
  assert.equal(result.issuer, issuer);
});

for (const [name, patch, expectedError] of [
  ["issuer mismatch", { iss: "https://wrong.example/realm" }, /issuer_mismatch/],
  ["audience mismatch", { aud: "another-client" }, /audience_mismatch/],
  ["nonce mismatch", { nonce: "wrong-nonce" }, /nonce_mismatch/],
  ["expired token", { exp: now - 120 }, /token_expired/],
  ["future not-before", { nbf: now + 120 }, /token_not_yet_valid/],
  ["future issued-at", { iat: now + 120 }, /invalid_issued_at/],
  ["missing subject", { sub: "" }, /subject_missing/],
]) {
  test("rejects " + name, () => {
    assert.throws(() => validateIdToken(makeToken(patch), {
      issuer, audience, nonce: "expected-nonce", jwks, now,
    }), expectedError);
  });
}

test("rejects a token signed by an unknown key", () => {
  assert.throws(() => validateIdToken(makeToken(), {
    issuer, audience, nonce: "expected-nonce", jwks: { keys: [] }, now,
  }), /signing_key_not_found/);
});

test("rejects unsigned and non-RS256 tokens", () => {
  assert.throws(() => validateIdToken(makeToken({}, { alg: "none" }), {
    issuer, audience, nonce: "expected-nonce", jwks, now,
  }), /unsupported_jwt_header/);
});

test("rejects invalid signatures", () => {
  const parts = makeToken().split(".");
  const signature = Buffer.from(parts[2], "base64url");
  signature[0] ^= 0x01;
  const tamperedToken = parts[0] + "." + parts[1] + "." + signature.toString("base64url");
  assert.throws(() => validateIdToken(tamperedToken, {
    issuer, audience, nonce: "expected-nonce", jwks, now,
  }), /invalid_signature/);
});

test("rejects multi-audience tokens without the expected authorized party", () => {
  assert.throws(() => validateIdToken(makeToken({ aud: [audience, "other-client"] }), {
    issuer, audience, nonce: "expected-nonce", jwks, now,
  }), /authorized_party_required/);
});
