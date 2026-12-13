const issuer = process.env.POC_ISSUER ?? "http://idp.localtest.me:8080";
const username = process.env.POC_TEST_USERNAME;
const password = process.env.POC_TEST_PASSWORD;
const adminUsername = process.env.KC_BOOTSTRAP_ADMIN_USERNAME;
const adminPassword = process.env.KC_BOOTSTRAP_ADMIN_PASSWORD;

if (!username || !password || !adminUsername || !adminPassword) {
  throw new Error("Missing local-only synthetic user setup variables.");
}
const tokenResponse = await fetch(issuer + "/realms/master/protocol/openid-connect/token", {
  method: "POST",
  headers: { "Content-Type": "application/x-www-form-urlencoded" },
  body: new URLSearchParams({
    grant_type: "password", client_id: "admin-cli",
    username: adminUsername, password: adminPassword,
  }),
});
if (!tokenResponse.ok) throw new Error("Could not authenticate the local Keycloak bootstrap administrator.");
const tokenSet = await tokenResponse.json();
const response = await fetch(issuer + "/admin/realms/frahoosh-poc/users", {
  method: "POST",
  headers: { Authorization: "Bearer " + tokenSet.access_token, "Content-Type": "application/json" },
  body: JSON.stringify({
    username, enabled: true, emailVerified: true,
    attributes: { poc_subject: ["synthetic-user-001"] },
    credentials: [{ type: "password", value: password, temporary: false }],
  }),
});
if (response.status !== 201 && response.status !== 409) {
  throw new Error("Could not create the synthetic local test account.");
}
process.stdout.write("Synthetic local Keycloak test account is ready.\n");
