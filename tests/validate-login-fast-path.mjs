import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { clearLegacyPasswordMarker } from "../supabase/functions/_shared/legacy-password-marker-cleanup.mjs";
import { getTrustedClientIp } from "../supabase/functions/_shared/auth-ip-forwarding.mjs";

const portal = readFileSync("portal.html", "utf8");
const login = readFileSync("supabase/functions/login-by-username/index.ts", "utf8");
const wrapper = readFileSync("supabase/functions/school-portal-login/index.ts", "utf8");

assert.ok(portal.includes("const processorUrl=window.FRAHOOSH_LOGIN_ROUTER?.selectEndpoint") &&
  portal.includes("const authUrl=processorUrl||supabaseUrl+'/functions/v1/login-by-username';"),
  "The user-facing portal must use a configured staging processor when present and preserve the direct fast-path fallback");
assert.ok(!portal.includes("const authUrl=supabaseUrl+'/functions/v1/school-portal-login';"),
  "The user-facing portal must not retain the old two-function login chain");
assert.ok(login.includes('admin.rpc(\n        "resolve_school_portal_login"') &&
  login.includes("p_auth_user_id: data.user.id") &&
  login.includes("accessContext?.account_authorized !== true") &&
  login.includes("membership.school_id === selectedSchoolId"),
  "Direct login must preserve both restricted RPC phases, account ownership and active school membership");
assert.ok(login.includes("requireActiveSubscription") && login.includes("subscriptionActive = accessContext.subscription_active === true") &&
  login.includes("studentMatchCount !== 1"),
  "Direct login must preserve subscription and unique student roster checks");
assert.ok(login.includes("signInWithPassword") && login.includes("normalizedNumericPassword !== password"),
  "Direct login must preserve exact password validation and Persian/Arabic numeric keypad compatibility");

assert.ok(login.includes('Deno.env.get("SUPABASE_AUTH_IP_FORWARDING_ENABLED")') &&
  login.includes('serviceKey.startsWith("sb_secret_")') &&
  login.includes('"Sb-Forwarded-For": trustedClientIp') &&
  login.includes('getTrustedClientIp(req.headers)'),
  "Auth IP forwarding must be opt-in, require a modern secret API key, and use only a trusted gateway IP");

assert.ok(login.includes("request_id: requestId") &&
  login.includes("کمی بعد دوباره تلاش کنید") && !login.includes("۱۵ دقیقه دیگر دوباره تلاش کنید"),
  "Login timing logs must be correlatable without PII and rate-limit guidance must not invent a fixed wait");

assert.equal(getTrustedClientIp(new Headers({ "cf-connecting-ip": "203.0.113.42" })), "203.0.113.42");
assert.equal(getTrustedClientIp(new Headers({ "cf-connecting-ip": "2001:db8::1" })), "2001:db8::1");
assert.equal(getTrustedClientIp(new Headers({ "cf-connecting-ip": "999.1.1.1" })), null);
assert.equal(getTrustedClientIp(new Headers({ "cf-connecting-ip": "203.0.113.1, 198.51.100.2" })), null);
assert.equal(getTrustedClientIp(new Headers({ "x-forwarded-for": "203.0.113.42" })), null,
  "Caller-controlled forwarding headers must never be trusted");
assert.ok(login.includes("school_id: selectedSchoolId") && login.includes("school_name: String(selectedSchool?.name") &&
  login.includes("available_roles: availableRoles") && login.includes("user: requestedRole ? { id: data.user.id } : data.user"),
  "Direct login must return the school and role context expected by the existing portal");
assert.ok(login.includes("resolveTrustedClassroomGroup(portalClassName)") &&
  login.includes("classroom_group_id: classroomGroupId"),
  "The student group must be derived server-side from the roster class returned by the trusted RPC");
assert.ok(login.includes("deferLegacyPasswordMarkerCleanup") && login.includes("clearLegacyPasswordMarker(admin, data.user, requestedRole)"),
  "Direct login must retain legacy metadata cleanup only after all authorization checks succeed");
let updateCalls = 0;
const fakeAdmin = { auth: { admin: { updateUserById: async (id, patch) => {
  updateCalls++;
  assert.equal(id, "test-user");
  assert.equal(patch.app_metadata.must_change_password, false);
  assert.equal(patch.app_metadata.keep, "value");
  return { error: null };
} } } };
const noMarker = await clearLegacyPasswordMarker(fakeAdmin, { id: "test-user", app_metadata: { keep: "value" } }, "student");
assert.equal(noMarker.changed, false);
assert.equal(updateCalls, 0, "A normal login must not perform an unnecessary Auth metadata update");
const marker = await clearLegacyPasswordMarker(fakeAdmin, { id: "test-user", app_metadata: { must_change_password: true, keep: "value" } }, "student");
assert.equal(marker.changed, true);
assert.equal(updateCalls, 1, "Only a legacy-marked account may trigger the metadata cleanup");

assert.ok(wrapper.includes("defer_legacy_password_marker_cleanup: true"),
  "The compatibility wrapper must defer marker cleanup to avoid duplicating the admin update");
assert.ok(!login.includes("body?.classroom_group_id") && !login.includes("body?.group_id"),
  "A browser-supplied group identifier must never determine a student's server-side route");

console.log("Direct portal login fast-path and trusted group routing checks passed.");
