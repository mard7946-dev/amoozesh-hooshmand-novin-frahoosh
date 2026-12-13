export const GATEWAY_URLS = Object.freeze([
  "http://127.0.0.1:8081",
  "http://127.0.0.1:8082",
  "http://127.0.0.1:8083",
]);

const REQUIRED_ENDPOINTS = Object.freeze([
  "authorization_endpoint",
  "token_endpoint",
  "jwks_uri",
]);

export function validateSharedDiscovery(documents, expectedIssuer) {
  if (!Array.isArray(documents) || documents.length !== 3) {
    throw new Error("Exactly three gateway discovery documents are required.");
  }
  if (typeof expectedIssuer !== "string" || !expectedIssuer.startsWith("http://idp.localtest.me:8080/")) {
    throw new Error("Unexpected local PoC issuer.");
  }

  for (let index = 0; index < documents.length; index += 1) {
    const document = documents[index];
    if (!document || document.issuer !== expectedIssuer) {
      throw new Error("Gateway " + (index + 1) + " does not use the shared issuer.");
    }
    for (const key of REQUIRED_ENDPOINTS) {
      const value = document[key];
      if (typeof value !== "string") {
        throw new Error("Gateway " + (index + 1) + " is missing " + key + ".");
      }
      const endpoint = new URL(value);
      const issuer = new URL(expectedIssuer);
      if (endpoint.origin !== issuer.origin || !endpoint.pathname.startsWith(issuer.pathname)) {
        throw new Error("Gateway " + (index + 1) + " exposes an endpoint outside the shared issuer.");
      }
    }
  }
  return Object.freeze({ gatewayCount: 3, issuer: expectedIssuer, sharedIdentityAuthority: true });
}
