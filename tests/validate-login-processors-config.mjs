import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const configs = [1, 2, 3].map(node => ({
  node,
  source: readFileSync("services/login-processors/node-" + node + "/wrangler.toml", "utf8"),
}));
const names = new Set();
for (const { node, source } of configs) {
  const name = source.match(/^name = "([^"]+)"/m)?.[1];
  const id = source.match(/^LOGIN_NODE_ID = "([^"]+)"/m)?.[1];
  const main = source.match(/^main = "([^"]+)"/m)?.[1];
  assert.equal(name, "frahoosh-login-node-" + node);
  assert.equal(id, "node-" + node);
  assert.equal(main, "../shared/src/index.mjs");
  assert.ok(!names.has(name), "Worker names must be unique");
  names.add(name);
  assert.ok(source.includes('compatibility_date = "2026-12-13"'));
  assert.ok(source.includes("[observability]") && source.includes("enabled = true"));
  assert.ok(source.includes("[observability.traces]") && source.includes("enabled = true"));
  assert.ok(source.includes('ALLOWED_ORIGINS = "http://localhost:4173"'));
  assert.ok(!source.includes("gtmmllcxhdejwjjnyzrh"));
  assert.ok(!source.includes("SUPABASE_ANON_KEY ="));
}
assert.equal(names.size, 3);
const worker = readFileSync("services/login-processors/shared/src/index.mjs", "utf8");
assert.ok(worker.includes('"/functions/v1/login-by-username"'));
assert.ok(worker.includes('BLOCKED_PRODUCTION_PROJECT_REF = "gtmmllcxhdejwjjnyzrh"'));
assert.ok(worker.includes('redirect: "manual"'));
assert.ok(worker.includes('headers.set("Cache-Control", "no-store, private")'));
assert.ok(worker.includes('payload.require_active_subscription !== true'));
assert.ok(worker.includes('Object.hasOwn(payload, "classroom_group_id")'));
assert.ok(!worker.includes("console.log(username") && !worker.includes("console.log(password"));
console.log("Three staging Worker configurations passed.");
