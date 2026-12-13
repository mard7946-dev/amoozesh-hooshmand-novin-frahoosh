import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const source = readFileSync("scripts/benchmark-login-staging.mjs", "utf8");
assert.ok(source.includes('FRAHOOSH_STAGING_ONLY') && source.includes('"I_CONFIRM_STAGING"'),
  "Benchmark must require an explicit staging-only confirmation");
assert.ok(source.includes('BLOCKED_PRODUCTION_PROJECT_REF = "gtmmllcxhdejwjjnyzrh"'),
  "Benchmark must refuse the known production Supabase project");
assert.ok(source.includes('projectRef + ".supabase.co"') && source.includes('url.protocol !== "https:"'),
  "Benchmark must require an exact HTTPS host matching the declared staging project ref");
assert.ok(source.includes('/^frahoosh-test-[a-z0-9-]{3,48}$/i') &&
  source.includes('/^(TEST|STAGING)-[A-Z0-9-]{2,30}$/i'),
  "Benchmark must accept only synthetic test users and a test-only school code");
assert.ok(source.includes('users.length !== 242') &&
  source.includes('"group-1": 83, "group-2": 82, "group-3": 77'),
  "Benchmark must use the exact three-group fabricated test cohort");
assert.ok(source.includes('"login-by-username" : "school-portal-login"') &&
  source.includes('require_active_subscription: true'),
  "Benchmark must retain direct and compatibility modes while enforcing active staging subscription");
assert.ok(source.includes('["direct", "compatibility", "processors"]') &&
  source.includes("FRAHOOSH_STAGING_PROCESSOR_URLS_JSON") &&
  source.includes("FRAHOOSH_STAGING_ORIGIN") &&
  source.includes("actualNode !== expectedNode") &&
  source.includes("payload.profile?.classroom_group_id === user.expected_group"),
  "Benchmark must verify the three selected processor nodes and server-trusted student group");
assert.ok(source.includes('Promise.all(config.users.map') && source.includes('AbortSignal.timeout(20000)'),
  "Benchmark must send one bounded-time request per synthetic account without retry loops");
assert.ok(source.includes('p50: percentile') && source.includes('p95') && source.includes('p99') &&
  source.includes('target_p95_ms: 3000') && source.includes("processor_mismatches"),
  "Benchmark must report p50/p95/p99 and the three-second p95 target");
assert.ok(!source.includes('console.log(user.username') && !source.includes('console.log(user.password') &&
  !source.includes('access_token:') && !source.includes('refresh_token:'),
  "Benchmark must never print credentials or session tokens");

console.log("Staging login benchmark safety checks passed.");
