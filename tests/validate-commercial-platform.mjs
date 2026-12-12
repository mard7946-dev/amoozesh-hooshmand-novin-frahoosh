import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const migration = readFileSync("supabase/migrations/20261031180000_commercial_platform_management.sql", "utf8");
for (const marker of [
  "platform_audit_logs",
  "schools_school_code_ci_uidx",
  "private.frahoosh_is_platform_admin()",
  "frahoosh_platform_create_school",
  "frahoosh_platform_set_school_status",
  "frahoosh_platform_set_subscription",
  "revoke all on function",
  "grant execute"
]) assert.ok(migration.includes(marker), "Commercial migration missing security/management marker: " + marker);
assert.ok(!/grant\s+execute\s+on\s+function[^;]+\s+to\s+anon/i.test(migration), "Platform RPCs must never be executable by anon");
assert.ok(migration.includes("security definer") && migration.includes("set search_path = ''"), "Privileged SQL functions must pin an empty search_path");
assert.ok(migration.includes("school.created") && migration.includes("school.status_changed") && migration.includes("subscription.created"), "All privileged school and subscription changes must be audited");

const featureMigration = readFileSync("supabase/migrations/20261113150000_platform_classroom_control_and_demo_trials.sql", "utf8");
const pricingTrialMigration = readFileSync("supabase/migrations/20261115100000_remove_subscription_pricing_and_extend_demo_trial.sql", "utf8");
for (const marker of [
  "platform_feature_flags",
  "classroom_online_enabled",
  "frahoosh_platform_set_classroom_service_enabled",
  "frahoosh_platform_create_demo_school",
  "private.frahoosh_is_platform_admin()",
  "school.demo_created",
  "classroom.service_toggled",
  "private.frahoosh_current_school_id()",
  "private.frahoosh_school_access_active(v_school_id)",
  "revoke all on function",
  "grant execute"
]) assert.ok(featureMigration.includes(marker), "Platform feature migration missing marker: " + marker);
assert.ok(!/grant\s+execute\s+on\s+function[^;]+\s+to\s+anon/i.test(featureMigration), "Platform feature RPCs must never be executable by anon");
assert.ok(featureMigration.includes("security definer") && featureMigration.includes("set search_path = ''"), "Platform feature RPCs must pin an empty search_path");

const managerMigration = readFileSync("supabase/migrations/20261031190000_school_manager_invitation.sql", "utf8");
for (const marker of [
  "frahoosh_platform_attach_school_manager",
  "current_user <> 'service_role'",
  "school_memberships",
  "owner_auth_user_id",
  "role = 'manager' and is_active = true",
  "school.manager_invited",
  "grant execute",
  "to service_role"
]) assert.ok(managerMigration.includes(marker), "Manager invitation migration missing marker: " + marker);
assert.ok(!/grant\s+execute\s+on\s+function[^;]+\s+to\s+(public|anon|authenticated)/i.test(managerMigration), "Manager attachment RPC must be service-role-only");
assert.ok(managerMigration.includes("p_actor_auth_user_id uuid," + String.fromCharCode(10) + "  p_phone text default null," + String.fromCharCode(10) + "  p_national_code text default null"), "Required actor argument must precede optional manager fields");
assert.ok(managerMigration.includes("revoke all on function public.frahoosh_platform_attach_school_manager(uuid,uuid,text,text,text,uuid,text,text)"), "RPC revoke signature must match all eight function arguments");
assert.ok(managerMigration.includes("grant execute on function public.frahoosh_platform_attach_school_manager(uuid,uuid,text,text,text,uuid,text,text)"), "Service-role grant signature must match all eight function arguments");

const sensitiveRpcMigration = readFileSync("supabase/migrations/20261031210000_restrict_sensitive_public_rpcs.sql", "utf8");
for (const rpc of ["finance_audit_row()", "lookup_auth_email_by_national_code(text)"]) {
  assert.ok(sensitiveRpcMigration.includes("alter function public." + rpc + "\n  set search_path = ''"), "Sensitive RPC must pin an empty search_path: " + rpc);
  assert.ok(sensitiveRpcMigration.includes("revoke all on function public." + rpc + "\n  from public, anon, authenticated"), "Sensitive RPC must be revoked from client roles: " + rpc);
  assert.ok(sensitiveRpcMigration.includes("grant execute on function public." + rpc + "\n  to service_role"), "Sensitive RPC must remain available to server-side service role: " + rpc);
}

const fn = readFileSync("supabase/functions/platform-management/index.ts", "utf8");
for (const marker of [
  "admin.auth.getUser",
  'from("platform_admins")',
  'action === "overview"',
  'action === "set_classroom_service"',
  'action === "create_demo_school"',
  'action === "create_school"',
  'action === "set_school_status"',
  'action === "set_subscription"',
  'action === "invite_school_manager"',
  "admin.auth.admin.createUser",
  "must_change_password: false",
  "frahoosh_platform_attach_school_manager",
  "admin.auth.admin.deleteUser",
  'rpc("frahoosh_platform_create_school"',
  'rpc("frahoosh_platform_set_school_status"',
  'rpc("frahoosh_platform_set_subscription"',
  'frahoosh_platform_set_classroom_service_enabled',
  'frahoosh_platform_create_demo_school',
  'classroom_service_enabled'
]) assert.ok(fn.includes(marker), "Platform management API missing marker: " + marker);
assert.ok(fn.includes("req.headers.get(\"apikey\")") || fn.includes("SUPABASE_ANON_KEY"), "Platform management API must initialize its user-scoped RPC client with the public key");
assert.ok(!fn.includes("body?.is_admin") && !fn.includes("body?.platform_admin"), "Platform management API must not trust a client-supplied admin flag");
assert.ok(fn.includes("auth.user.id"), "Platform admin access must be bound to the authenticated user");
assert.ok(fn.includes(".replace(/\\D/g") && fn.includes("/^09\\d{9}$/") && fn.includes("/^\\d{10}$/"), "Manager contact validation must use digit regexes");
assert.ok(fn.includes("frahoosh.invalid") && fn.includes("initial_password"), "Manager accounts must use a reserved internal identity and an initial password, without email delivery");
assert.ok(fn.includes("userClient.rpc"), "Privileged SQL RPCs must receive the authenticated caller JWT, not the service-role identity.");

const internalManagerMigration = readFileSync("supabase/migrations/20261113170000_allow_internal_manager_auth_identity.sql", "utf8");
assert.ok(internalManagerMigration.includes("manager[+]") && internalManagerMigration.includes("frahoosh[.]invalid") && internalManagerMigration.includes("current_user <> 'service_role'"), "Internal manager identity migration must narrowly validate .invalid aliases and remain service-role-only");

const page = readFileSync("platform-admin.html", "utf8");
assert.ok(page.indexOf("ایجاد نسخه آزمایشی رایگان یک‌ماهه") < page.indexOf("ثبت مدرسه با اشتراک تجاری"), "The free demo flow must be the first school-creation option");
assert.ok(page.includes("دموی رایگان ۳۰ روزه مستقل از اشتراک تجاری است"), "The demo flow must clearly state that it is independent of commercial subscriptions");
assert.ok(page.includes("invite_school_manager") && page.includes("دعوت مدیر مدرسه"), "Platform admin UI must provide school-manager invitations");
assert.ok(page.includes("managerInitialPassword") && !page.includes("managerEmail"), "Manager creation form must request an initial password and contain no email field");
assert.ok(page.includes("/functions/v1/platform-management"), "Platform admin UI must call its protected Edge Function");
assert.ok(page.includes("frahoosh_novin_access_token"), "Platform admin UI must reuse the authenticated session token");
assert.ok(!page.includes("service_role") && !page.includes("sb_secret_"), "No service-role or secret key may appear in the browser");
assert.ok(!page.includes("money(plan.price_irr)") && !page.includes("money(sub.price_irr)") && !page.includes("price_irr") && !page.includes("قیمت") && !page.includes("ریال"), "Subscription pricing must be completely absent from the platform dashboard");
for (const feature of ["ثبت مدرسه با اشتراک تجاری", "مدارس ثبت‌شده", "گزارش فعالیت مدیر کل", "ثبت اشتراک جدید", "تعلیق", "کنترل سراسری کلاس آنلاین", "ایجاد نسخه آزمایشی رایگان یک‌ماهه"]) {
  assert.ok(page.includes(feature), "Platform admin UI missing feature: " + feature);
}
const scripts = [...page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(x => x[1]).filter(x => x.trim());
assert.ok(scripts.length, "Platform admin page must contain application JavaScript");
for (const script of scripts) assert.doesNotThrow(() => new Function(script), "Platform admin JavaScript must parse");

const portal = readFileSync("portal.html", "utf8");
assert.ok(portal.includes('step==="accept-invite"') && portal.includes("/auth/v1/user"), "The deployed portal must accept manager invitations and set passwords");
assert.ok(portal.includes('inviteType==="invite"') && portal.includes("history.replaceState"), "Invitation acceptance must validate invite tokens and remove them from the URL");
const publish = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");
assert.ok(publish.includes("'platform-admin.html'"), "Changes to platform-admin.html must trigger Pages deployment");
assert.ok(publish.includes("platform-admin.html"), "Pages artifact must include the platform admin page");

console.log("Commercial platform checks passed: privileged API, audited SQL RPCs, school/subscription UI, secret-free browser code, and deployment packaging.");

const schoolPortalLogin = readFileSync("supabase/functions/school-portal-login/index.ts", "utf8");
const usernameLogin = readFileSync("supabase/functions/login-by-username/index.ts", "utf8");
const loginRpcMigration = readFileSync("supabase/migrations/20261212100000_aggregate_school_portal_login_lookups.sql", "utf8");
assert.ok(usernameLogin.includes("if (!memberships.some(") && loginRpcMigration.includes("m.is_active = true") &&
  loginRpcMigration.includes("revoke all on function public.resolve_school_portal_login") &&
  loginRpcMigration.includes("to service_role"),
  "Authentication must require active school memberships through a service-role-only RPC");
assert.ok(schoolPortalLogin.includes("if (!memberships.length ||") && schoolPortalLogin.includes("login.subscription_active !== true"), "School portal must reject missing membership or subscription context before issuing a session");
console.log("School portal authentication checks passed: active school membership and subscription are mandatory before issuing a portal session.");

const rosterPolicyMigration = readFileSync("supabase/migrations/20261106193946_scope_student_roster_read_to_teacher_schedule_20261106.sql", "utf8");
assert.ok(rosterPolicyMigration.includes('DROP POLICY IF EXISTS "staff students select"') && rosterPolicyMigration.includes('DROP POLICY IF EXISTS "students staff read"'), "Broad all-staff student roster policies must be removed");
assert.ok(rosterPolicyMigration.includes("public.weekly_schedule_entries") && rosterPolicyMigration.includes("w.teacher_username") && rosterPolicyMigration.includes("private.frahoosh_current_school_id()"), "Teacher student visibility must be derived from the authenticated teacher's school-scoped weekly schedule");
assert.ok(rosterPolicyMigration.includes("students_teacher_assigned_read") && rosterPolicyMigration.includes("students_management_read"), "Student roster read access must distinguish assigned teachers from school management");
console.log("Student roster RLS checks passed: teachers are limited to students in their assigned weekly schedule.");

const classroomAuthorize = readFileSync("supabase/functions/classroom-authorize/index.ts", "utf8");
const classroomRealtime = readFileSync("supabase/functions/classroom-realtime-token/index.ts", "utf8");
const classroomMeetings = readFileSync("supabase/functions/classroom-meetings/index.ts", "utf8");
for (const source of [classroomAuthorize, classroomRealtime, classroomMeetings]) {
  assert.ok(source.includes('from("platform_feature_flags")'), "Every online classroom entry path must check the global platform switch");
  assert.ok(source.includes("classroom_online_enabled"), "Global classroom switch key is missing");
}
assert.ok(classroomAuthorize.includes("classroomFlagResult.data?.enabled === true") && classroomAuthorize.includes("schoolClassroomResult.data.online_class_enabled === true") && classroomAuthorize.includes("canEnterOnlineClass(") && classroomAuthorize.includes("online_service_enabled: onlineServiceEnabled"), "Global and per-school switches must block online-room entry without blocking timetable reads");
assert.ok(classroomAuthorize.includes("کلاس آنلاین در این مدرسه یا در سطح سامانه غیرفعال است") && classroomAuthorize.includes("return reply({ ok: false, service_disabled: true"), "Disabled online-room entry must be denied with a clear message while staff timetable access remains available");
assert.ok(pricingTrialMigration.includes("interval '1 month'") && pricingTrialMigration.includes("2147483647"), "Demo schools must receive an isolated one-month trial without a student cap");
assert.ok(!pricingTrialMigration.includes("price_irr") && !pricingTrialMigration.includes("قیمت طرح اشتراک معتبر نیست"), "Subscription provisioning must not depend on or expose pricing");
console.log("Global classroom control, price-free subscriptions, and one-month isolated trial checks passed.");
