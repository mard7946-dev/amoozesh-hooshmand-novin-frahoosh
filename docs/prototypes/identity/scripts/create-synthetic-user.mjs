import { chmod, mkdir, readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const realmName = "frahoosh-poc";
const username = process.env.POC_TEST_USERNAME;
const password = process.env.POC_TEST_PASSWORD;
if (!username || !/^[a-z0-9-]{6,64}$/.test(username) || !password || password.length < 24) {
  throw new Error("A generated local-only synthetic username and strong random password are required.");
}

const sourcePath = resolve("realm/frahoosh-poc-realm.json");
const realm = JSON.parse(await readFile(sourcePath, "utf8"));
if (realm.realm !== realmName || !Array.isArray(realm.clients)) {
  throw new Error("The checked-in Keycloak realm configuration is invalid.");
}

// Include the one-off synthetic account in the realm import itself. Complete
// the non-sensitive profile fields so Keycloak does not interrupt OIDC with
// its mandatory VERIFY_PROFILE action during the browser test.
realm.users = [{
  username,
  email: "frahoosh-poc-student@example.invalid",
  firstName: "Synthetic",
  lastName: "Student",
  enabled: true,
  emailVerified: true,
  requiredActions: [],
  attributes: { poc_subject: ["synthetic-user-001"] },
  credentials: [{ type: "password", value: password, temporary: false }],
}];

const importDirectory = resolve("realm-import");
await mkdir(importDirectory, { recursive: true, mode: 0o755 });
await chmod(importDirectory, 0o755);
const destination = resolve(importDirectory, "frahoosh-poc-realm.json");
await writeFile(destination, JSON.stringify(realm, null, 2) + "\n", { flag: "w", mode: 0o644 });
await chmod(destination, 0o644);
process.stdout.write("Created a temporary realm import with one synthetic local-only user.\n");
