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
  const anonKey = String(env.FRAHOOSH_STAGING_ANON_KEY ?? "").trim();
  if (!anonKey) throw new Error("Staging anon key is missing.");
  const mode = String(env.FRAHOOSH_STAGING_LOGIN_MODE ?? "direct").trim();
  if (!["direct", "compatibility"].includes(mode)) {
    throw new Error("Login mode must be direct or compatibility.");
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
  return { url: url.origin, projectRef, anonKey, mode, users };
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
    const started = performance.now();
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": config.anonKey,
          "Authorization": "Bearer " + config.anonKey,
        },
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
      const groupMatches = config.mode !== "direct" ||
        payload.profile?.classroom_group_id === user.expected_group;
      const sessionValid = Boolean(payload.session?.access_token && payload.user?.id);
      return {
        group: user.expected_group,
        latency,
        status: response.status,
        ok: response.ok && sessionValid && groupMatches,
        groupMismatch: response.ok && !groupMatches,
      };
    } catch {
      return {
        group: user.expected_group,
        latency: Math.round(performance.now() - started),
        status: 0,
        ok: false,
        groupMismatch: false,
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
    latency_ms: {
      p50: percentile(latencies, 0.50),
      p95,
      p99: percentile(latencies, 0.99),
      max: latencies.length ? Math.max(...latencies) : null,
    },
    failures_by_http_status: failuresByStatus,
    groups,
    target_p95_ms: 3000,
    target_met: results.every(item => item.ok) && p95 !== null && p95 <= 3000,
  };
  console.log(JSON.stringify(summary, null, 2));
  if (!summary.target_met) process.exitCode = 2;
}

await run();
