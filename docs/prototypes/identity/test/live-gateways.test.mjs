import test from "node:test";
import assert from "node:assert/strict";
import { GATEWAY_URLS, validateSharedDiscovery } from "../src/discovery-contract.mjs";

const enabled = process.env.POC_LIVE === "1";
const issuer = "http://idp.localtest.me:8080/realms/frahoosh-poc";

test("live three-gateway discovery uses one issuer", { skip: !enabled }, async () => {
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
});
