import test from "node:test";
import assert from "node:assert/strict";
import { validateSharedDiscovery } from "../src/discovery-contract.mjs";

const issuer = "http://idp.localtest.me:8080/realms/frahoosh-poc";
const document = () => ({
  issuer,
  authorization_endpoint: issuer + "/protocol/openid-connect/auth",
  token_endpoint: issuer + "/protocol/openid-connect/token",
  jwks_uri: issuer + "/protocol/openid-connect/certs",
});

test("accepts three gateways backed by one identical OIDC issuer", () => {
  const result = validateSharedDiscovery([document(), document(), document()], issuer);
  assert.equal(result.gatewayCount, 3);
  assert.equal(result.sharedIdentityAuthority, true);
  assert.equal(result.issuer, issuer);
});

test("rejects a gateway configured with a different issuer", () => {
  const second = { ...document(), issuer: "http://other-idp.local/realms/frahoosh-poc" };
  assert.throws(() => validateSharedDiscovery([document(), second, document()], issuer), /shared issuer/);
});

test("rejects token or key endpoints outside the shared issuer", () => {
  const compromised = { ...document(), jwks_uri: "http://attacker.local/keys" };
  assert.throws(() => validateSharedDiscovery([document(), compromised, document()], issuer), /outside the shared issuer/);
});

test("rejects incomplete or non-three-node configurations", () => {
  assert.throws(() => validateSharedDiscovery([document(), document()], issuer), /Exactly three/);
  const incomplete = { ...document() };
  delete incomplete.token_endpoint;
  assert.throws(() => validateSharedDiscovery([document(), incomplete, document()], issuer), /missing token_endpoint/);
});
