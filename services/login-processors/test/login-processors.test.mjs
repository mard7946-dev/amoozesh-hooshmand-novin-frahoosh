import test from "node:test";
import assert from "node:assert/strict";
import worker, { MAX_BODY_BYTES, resolveTarget } from "../shared/src/index.mjs";

const origin = "https://staging.example.test";
const env = {
  LOGIN_NODE_ID: "node-1",
  ALLOWED_ORIGINS: origin,
  SUPABASE_LOGIN_URL: "https://wywxgdgvweujfrvyozjw.supabase.co/functions/v1/login-by-username",
  SUPABASE_STAGING_PROJECT_REF: "wywxgdgvweujfrvyozjw",
  SUPABASE_ANON_KEY: "staging-publishable-key",
};
const validPayload = {
  username: "frahoosh-test-7-1",
  password: "synthetic-password",
  role: "student",
  school_code: "STAGING-FRAH001",
  require_active_subscription: true,
};

function request(path, { method = "POST", headers = {}, body } = {}) {
  return new Request("https://login-node.example" + path, {
    method,
    headers: { "Content-Type": "application/json", Origin: origin, ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
}

test("health endpoint reports node identity without exposing upstream secrets", async () => {
  const response = await worker.fetch(request("/health", { method: "GET" }), env);
  const payload = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(payload, { status: "ok", node: "node-1", configured: true });
  assert.equal(JSON.stringify(payload).includes("wywxgdgvweujfrvyozjw"), false);
  assert.equal(JSON.stringify(payload).includes("staging-publishable-key"), false);
});

test("health endpoint remains available but marks an unconfigured node", async () => {
  const response = await worker.fetch(request("/health", { method: "GET" }), { LOGIN_NODE_ID: "node-2" });
  assert.equal((await response.json()).configured, false);
});

test("preflight is allowed only for a configured origin", async () => {
  const response = await worker.fetch(request("/login", { method: "OPTIONS" }), env);
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(response.headers.get("Access-Control-Allow-Methods"), "POST, OPTIONS");
  assert.equal(response.headers.get("Access-Control-Allow-Headers"), "content-type");
});

test("rejects untrusted origins without contacting Supabase", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => { called = true; return new Response("unexpected"); };
  try {
    const response = await worker.fetch(request("/login", {
      headers: { Origin: "https://untrusted.example.test" },
      body: validPayload,
    }), env);
    assert.equal(response.status, 403);
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects invalid roles, missing subscription requirement and browser group spoofing", async () => {
  for (const patch of [
    { role: "unknown" },
    { require_active_subscription: false },
    { classroom_group_id: "group-1" },
    { group_id: "group-1" },
  ]) {
    const response = await worker.fetch(request("/login", {
      body: { ...validPayload, ...patch },
    }), env);
    assert.equal(response.status, 400);
  }
});

test("forwards only to the fixed staging login endpoint with the configured publishable key", async () => {
  const originalFetch = globalThis.fetch;
  let captured;
  globalThis.fetch = async (url, init) => {
    captured = { url: String(url), init };
    return new Response(JSON.stringify({
      session: { access_token: "synthetic-access-token" },
      user: { id: "synthetic-user-id" },
      profile: { classroom_group_id: "group-1" },
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  };
  try {
    const response = await worker.fetch(request("/login", {
      headers: { "Authorization": "Bearer attacker-token", "apikey": "attacker-key" },
      body: validPayload,
    }), env);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("Cache-Control"), "no-store, private");
    assert.equal(response.headers.get("X-Frahoosh-Login-Node"), "node-1");
    assert.equal(captured.url, env.SUPABASE_LOGIN_URL);
    assert.equal(captured.init.headers.Authorization, "Bearer " + env.SUPABASE_ANON_KEY);
    assert.equal(captured.init.headers.apikey, env.SUPABASE_ANON_KEY);
    assert.equal(captured.init.redirect, "manual");
    assert.deepEqual(JSON.parse(new TextDecoder().decode(captured.init.body)), validPayload);
    const payload = await response.json();
    assert.equal(payload.profile.classroom_group_id, "group-1");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("allows only the exact configured staging project and rejects production or unknown projects", () => {
  assert.equal(resolveTarget({
    ...env,
    SUPABASE_LOGIN_URL: "https://gtmmllcxhdejwjjnyzrh.supabase.co/functions/v1/login-by-username",
  }), null);
  assert.equal(resolveTarget({
    ...env,
    SUPABASE_LOGIN_URL: "https://abcdefghijklmnopqrst.supabase.co/functions/v1/login-by-username",
  }), null);
  assert.equal(resolveTarget({
    ...env,
    SUPABASE_STAGING_PROJECT_REF: "abcdefghijklmnopqrst",
  }), null);
  assert.equal(resolveTarget({
    ...env,
    SUPABASE_LOGIN_URL: "https://attacker.example/functions/v1/login-by-username",
  }), null);
  assert.equal(resolveTarget({
    ...env,
    SUPABASE_LOGIN_URL: "https://abcdefghijklmnopqrst.supabase.co/functions/v1/other-function",
  }), null);
});

test("blocks redirects so the publishable key cannot be forwarded to another host", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, {
    status: 302,
    headers: { Location: "https://attacker.example/collect" },
  });
  try {
    const response = await worker.fetch(request("/login", { body: validPayload }), env);
    assert.equal(response.status, 502);
    assert.equal(response.headers.get("Location"), null);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("rejects request bodies larger than the fixed limit", async () => {
  const oversized = { ...validPayload, password: "x".repeat(MAX_BODY_BYTES) };
  const response = await worker.fetch(request("/login", { body: oversized }), env);
  assert.equal(response.status, 413);
});

test("returns a generic 503 when the upstream is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("sensitive upstream detail"); };
  try {
    const response = await worker.fetch(request("/login", { body: validPayload }), env);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).message, "سرویس ورود موقتاً در دسترس نیست.");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
