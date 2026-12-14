import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const source = readFileSync("portal-login-router.js", "utf8");
const urls = [
  "https://frahoosh-login-node-1.example.workers.dev/login",
  "https://frahoosh-login-node-2.example.workers.dev/login",
  "https://frahoosh-login-node-3.example.workers.dev/login",
];
function load(values) {
  const window = { FRAHOOSH_LOGIN_PROCESSOR_URLS: values };
  vm.runInNewContext(source, { window, URL, Math, String });
  return window.FRAHOOSH_LOGIN_ROUTER;
}

const router = load(urls);
assert.equal(router.isConfigured, true);
assert.equal(router.selectEndpoint("STAGING-FRAH001", "frahoosh-test-7-1"),
  urls[router.processorIndex("STAGING-FRAH001", "frahoosh-test-7-1")]);
assert.equal(router.selectEndpoint("STAGING-FRAH001", "frahoosh-test-7-1"),
  router.selectEndpoint("STAGING-FRAH001", "frahoosh-test-7-1"),
  "The same synthetic account must consistently select the same processor");
assert.equal(router.selectEndpoint("STAGING-FRAH001", "frahoosh-test-7-1"),
  router.selectEndpoint("staging-frah001", "frahoosh-test-7-1"),
  "School-code case must not alter processor selection");

const counts = [0, 0, 0];
for (let index = 0; index < 242; index++) {
  const username = "frahoosh-test-student-" + index;
  counts[router.processorIndex("STAGING-FRAH001", username)]++;
}
assert.ok(counts.every(count => count > 0), "All three processors must receive a share of the synthetic cohort");
assert.ok(Math.max(...counts) - Math.min(...counts) <= 30,
  "The 242-account synthetic cohort must not be heavily skewed toward one processor");

// Persian and Arabic-Indic digits normalize to the same stable routing key.
// This affects load distribution only; it never determines an authenticated user's group.
assert.equal(router.processorIndex("STAGING-FRAH001", "frahoosh-test-7-1"),
  router.processorIndex("STAGING-FRAH۰۰۱", "frahoosh-test-۷-۱"));
assert.equal(router.processorIndex("STAGING-FRAH001", "frahoosh-test-7-1"),
  router.processorIndex("STAGING-FRAH٠٠١", "frahoosh-test-٧-١"));

assert.equal(load([]).selectEndpoint("STAGING-FRAH001", "frahoosh-test-7-1"), null,
  "An empty staging URL list must keep the existing direct-login path");
assert.equal(load([urls[0], urls[1]]).isConfigured, false, "Exactly three processors are required");
assert.equal(load([urls[0], urls[1], "http://bad.example/login"]).isConfigured, false);
assert.equal(load([urls[0], urls[1], "https://evil.example/login"]).isConfigured, false);
assert.equal(load([urls[0], urls[1], urls[1]]).isConfigured, false);

console.log("Portal three-processor deterministic routing checks passed.");
