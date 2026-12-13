import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const username = process.env.POC_TEST_USERNAME;
const password = process.env.POC_TEST_PASSWORD;
if (!username || !/^[a-z0-9-]{6,64}$/.test(username) || !password || password.length < 24) {
  throw new Error("A generated local-only synthetic username and strong random password are required.");
}

const users = [{
  username,
  enabled: true,
  emailVerified: true,
  attributes: { poc_subject: ["synthetic-user-001"] },
  credentials: [{ type: "password", value: password, temporary: false }],
}];
const destination = resolve("realm/frahoosh-poc-users-0.json");
await writeFile(destination, JSON.stringify(users, null, 2) + "\n", { flag: "w", mode: 0o600 });
process.stdout.write("Created a temporary synthetic Keycloak import file.\n");
