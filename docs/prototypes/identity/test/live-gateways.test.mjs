import test from "node:test";
import assert from "node:assert/strict";
import { GATEWAY_URLS, validateSharedDiscovery } from "../src/discovery-contract.mjs";

const enabled = process.env.POC_LIVE === "1";
const issuer = "http://idp.localtest.me:8080/realms/frahoosh-poc";
const frontdoor = "http://127.0.0.1:8080";

test("live front door and all three gateways use one OIDC issuer", { skip: !enabled }, async () => {
  const frontHealth = await fetch(new URL("/health", frontdoor));
  assert.equal(frontHealth.status, 200, "front door is unavailable");

  const documents = [];
  for (const baseUrl of GATEWAY_URLS) {
    const health = await fetch(new URL("/ready", baseUrl));
    assert.equal(health.status, 200, baseUrl + " is not ready");
    const response = await fetch(new URL("/realms/frahoosh-poc/.well-known/openid-configuration", baseUrl));
    assert.equal(response.status, 200, baseUrl + " discovery failed");
    documents.push(await response.json());
  }
  const result = validateSharedDiscovery(documents, issuer);
  assert.equal(result.gatewayCount, 3);

  const publicDiscovery = await fetch(new URL("/realms/frahoosh-poc/.well-known/openid-configuration", frontdoor));
  assert.equal(publicDiscovery.status, 200, "front door discovery failed");
  const publicDocument = await publicDiscovery.json();
  assert.equal(publicDocument.issuer, issuer);
  assert.ok(publicDocument.token_endpoint.startsWith(issuer));
  assert.ok(publicDocument.jwks_uri.startsWith(issuer));
});
