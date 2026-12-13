import { performance } from "node:perf_hooks";

const GROUP_COUNTS = Object.freeze({ "group-1": 83, "group-2": 82, "group-3": 77 });
const BLOCKED_PRODUCTION_PROJECT_REF = "gtmmllcxhdejwjjnyzrh";
const REQUIRED_CONFIRMATION = "I_CONFIRM_STAGING";

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Math.round(sorted[Math.min(sorted.length - 1, Math.ceil(fraction * sorted.length) - 1)]);
}

function normalizeRouteValue(value) {
  return String(value ?? "").normalize("NFKC")
    .replace(/[۰-۹]/g, digit => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/[٠-٩]/g, digit => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/ي/g, "ی").replace(/ك/g, "ک").trim().toLowerCase();
}

function processorIndex(schoolCode, username) {
  const key = normalizeRouteValue(schoolCode) + "|" + normalizeRouteValue(username);
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) % 3;
}

function loadConfig(env = process.env) {
  if (env.FRAHOOSH_STAGING_ONLY !== REQUIRED_CONFIRMATION) {
    throw new Error("Staging-only guard missing; no requests were sent.");
  }
  const projectRef = String(env.FRAHOOSH_STAGING_PROJECT_REF ?? "").trim();
  if (!/^[a-z0-9]{20}$/.test(projectRef) || projectRef === BLOCKED_PRODUCTION_PROJECT_REF) {
    throw new Error("A valid non-production Supabase project ref is required.");
  }
  const url = new URL(String(env.FRAHOOSH_STAGING_SUPABASE_URL ?? ""));
  if (url.protocol !== "https:" || url.hostname !== projectRef + ".supabase.co" ||
      url.pathname !== "/" || url.search || url.hash) {
    throw new Error("Staging URL must exactly match https://<staging-project-ref>.supabase.co.");
  }
  const mode = String(env.FRAHOOSH_STAGING_LOGIN_MODE ?? "direct").trim();
  if (!["direct", "compatibility", "processors"].includes(mode)) {
    throw new Error("Login mode must be direct, compatibility or processors.");
  }
  const anonKey = String(env.FRAHOOSH_STAGING_ANON_KEY ?? "").trim();
  if (mode !== "processors" && !anonKey) throw new Error("Staging anon key is missing.");
  let processorUrls = [];
  let origin = "";
  if (mode === "processors") {
    try {
      processorUrls = JSON.parse(String(env.FRAHOOSH_STAGING_PROCESSOR_URLS_JSON ?? ""));
    } catch {
      throw new Error("Exactly three staging Worker URLs are required.");
    }
    if (!Array.isArray(processorUrls) || processorUrls.length !== 3) {
      throw new Error("Exactly three staging Worker URLs are required.");
    }
    processorUrls = processorUrls.map(value => {
      const endpoint = new URL(String(value));
      if (endpoint.protocol !== "https:" || !endpoint.hostname.endsWith(".workers.dev") ||
          endpoint.port || endpoint.pathname !== "/login" || endpoint.search || endpoint.hash) {
        throw new Error("Each processor URL must be an HTTPS workers.dev /login endpoint.");
      }
      return endpoint.href;
    });
    if (new Set(processorUrls).size !== 3) throw new Error("Processor URLs must be unique.");
    const rawOrigin = String(env.FRAHOOSH_STAGING_ORIGIN ?? "").trim();
    const parsedOrigin = new URL(rawOrigin);
    if (parsedOrigin.origin !== rawOrigin ||
        (parsedOrigin.protocol !== "https:" && !(parsedOrigin.protocol === "http:" && parsedOrigin.hostname === "localhost"))) {
      throw new Error("A staging HTTPS origin (or localhost for local tests) is required.");
    }
    origin = parsedOrigin.origin;
  }
  let users;
  try {
    users = JSON.parse(String(env.FRAHOOSH_STAGING_TEST_USERS_JSON ?? ""));
  } catch {
    throw new Error("Staging test-user JSON is missing or invalid.");
  }
  if (!Array.isArray(users) || users.length !== 242) {
    throw new Error("Exactly 242 fabricated staging users are required.");
  }
  const seen = new Set();
  const counts = { "group-1": 0, "group-2": 0, "group-3": 0 };
  let schoolCode = "";
  for (const user of users) {
    if (!user || user.role !== "student" ||
        typeof user.username !== "string" || !/^frahoosh-test-[a-z0-9-]{3,48}$/i.test(user.username) ||
        typeof user.password !== "string" || user.password.length < 8 ||
        typeof user.school_code !== "string" || !/^(TEST|STAGING)-[A-Z0-9-]{2,30}$/i.test(user.school_code) ||
        !Object.hasOwn(GROUP_COUNTS, user.expected_group)) {
      throw new Error("Every entry must be a fabricated student account in a TEST-/STAGING- school.");
    }
    const normalizedUsername = user.username.toLowerCase();
    if (seen.has(normalizedUsername)) throw new Error("Staging usernames must be unique.");
    seen.add(normalizedUsername);
    if (!schoolCode) schoolCode = user.school_code;
    if (schoolCode !== user.school_code) throw new Error("All test users must belong to the same staging school.");
    counts[user.expected_group]++;
  }
  for (const [group, expected] of Object.entries(GROUP_COUNTS)) {
    if (counts[group] !== expected) throw new Error("Incorrect fabricated test-user count for " + group + ".");
  }
  return { url: url.origin, projectRef, anonKey, mode, processorUrls, origin, users };
}

async function run() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    fail(error.message);
    return;
  }
  const functionName = config.mode === "direct" ? "login-by-username" : "school-portal-login";
  const endpoint = config.url + "/functions/v1/" + functionName;
  const results = await Promise.all(config.users.map(async user => {
    const nodeIndex = config.mode === "processors" ? processorIndex(user.school_code, user.username) : null;
    const requestEndpoint = nodeIndex === null ? endpoint : config.processorUrls[nodeIndex];
    const expectedNode = nodeIndex === null ? null : "node-" + (nodeIndex + 1);
    const started = performance.now();
    try {
      const headers = { "Content-Type": "application/json" };
      if (config.mode === "processors") headers.Origin = config.origin;
      else {
        headers.apikey = config.anonKey;
        headers.Authorization = "Bearer " + config.anonKey;
      }
      const response = await fetch(requestEndpoint, {
        method: "POST",
        headers,
        body: JSON.stringify({
          username: user.username,
          password: user.password,
          role: "student",
          school_code: user.school_code,
          require_active_subscription: true,
        }),
        signal: AbortSignal.timeout(20000),
      });
      const payload = await response.json().catch(() => ({}));
      const latency = Math.round(performance.now() - started);
      const groupMatches = config.mode === "compatibility" ||
        payload.profile?.classroom_group_id === user.expected_group;
      const sessionValid = Boolean(payload.session?.access_token && payload.user?.id);
      const actualNode = response.headers.get("x-frahoosh-login-node");
      const processorMismatch = config.mode === "processors" && actualNode !== expectedNode;
      return {
        group: user.expected_group,
        processor: expectedNode,
        latency,
        status: response.status,
        ok: response.ok && sessionValid && groupMatches && !processorMismatch,
        groupMismatch: response.ok && !groupMatches,
        processorMismatch,
      };
    } catch {
      return {
        group: user.expected_group,
        processor: expectedNode,
        latency: Math.round(performance.now() - started),
        status: 0,
        ok: false,
        groupMismatch: false,
        processorMismatch: false,
      };
    }
  }));

  const latencies = results.map(item => item.latency);
  const failuresByStatus = {};
  for (const item of results) {
    if (!item.ok) failuresByStatus[item.status] = (failuresByStatus[item.status] ?? 0) + 1;
  }
  const groups = {};
  for (const group of Object.keys(GROUP_COUNTS)) {
    const subset = results.filter(item => item.group === group);
    groups[group] = {
      requests: subset.length,
      successes: subset.filter(item => item.ok).length,
      p95_ms: percentile(subset.map(item => item.latency), 0.95),
    };
  }
  const p95 = percentile(latencies, 0.95);
  const summary = {
    environment: "staging",
    project_ref: config.projectRef,
    mode: config.mode,
    requests: results.length,
    successes: results.filter(item => item.ok).length,
    failures: results.filter(item => !item.ok).length,
    group_mismatches: results.filter(item => item.groupMismatch).length,
    processor_mismatches: results.filter(item => item.processorMismatch).length,
    processors: config.mode === "processors" ? Object.fromEntries(["node-1", "node-2", "node-3"].map(node => {
      const subset = results.filter(item => item.processor === node);
      return [node, {
        requests: subset.length,
        successes: subset.filter(item => item.ok).length,
        p95_ms: percentile(subset.map(item => item.latency), 0.95),
      }];
    })) : undefined,
    latency_ms: {
      p50: percentile(latencies, 0.50),
      p95,
      p99: percentile(latencies, 0.99),
      max: latencies.length ? Math.max(...latencies) : null,
    },
    failures_by_http_status: failuresByStatus,
    groups,
    target_p95_ms: 3000,
    target_met: results.every(item => item.ok) && p95 !== null && p95 <= 3000 && results.every(item => !item.processorMismatch),
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.target_met) process.exitCode = 2;
}

await run();
