import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const portal = readFileSync(new URL("../portal.html", import.meta.url), "utf8");
const edge = readFileSync(new URL("../supabase/functions/password-recovery/index.ts", import.meta.url), "utf8");
const login = readFileSync(new URL("../supabase/functions/login-by-username/index.ts", import.meta.url), "utf8");
const schoolLogin = readFileSync(new URL("../supabase/functions/school-portal-login/index.ts", import.meta.url), "utf8");
const migration = readFileSync(new URL("../supabase/migrations/20261206022432_password_recovery_one_time_registry.sql", import.meta.url), "utf8");
const config = readFileSync(new URL("../supabase/config.toml", import.meta.url), "utf8");

assert.ok(portal.includes('id="openRecovery"'), "Shared portal login must expose password recovery for all roles");
assert.ok(portal.includes('if(["student","parent"].includes(selectedRole?.id)){document.getElementById("recoveryIdentity").value=normalizeDigits(usernameInput.value.trim());}'), "Student and parent recovery must prefill the national-code identity from their already-entered username");
assert.ok(portal.includes('id="loginRecoveryHint"') && portal.includes("کد ملی الزاماً رمز فعلی نیست") && portal.includes("بازیابی شخصی هر حساب فقط یک‌بار مجاز است") && portal.includes("شماره همراه ثبت‌شده در پرونده مدرسه"), "Failed login must explain preserved existing passwords and one-time recovery without claiming the national code is always the current password");
assert.ok(!portal.includes("رمز اولیه دانش‌آموز معمولاً کد ملی ثبت‌شده است"), "Student guidance must not imply the national code is always the active password");
assert.ok(login.includes("password_auth_failed") && login.includes("account_not_found"), "Login diagnostics must distinguish invalid password from unresolved username without exposing credentials");
assert.ok(schoolLogin.includes("const status = loginResponse.status >= 400 && loginResponse.status <= 599 ? loginResponse.status : 502;") && schoolLogin.includes("پاسخ سرویس احراز هویت ناقص است"), "School login must preserve backend service errors instead of converting every failure to invalid credentials");
assert.ok(portal.includes("normalizeSchoolCode(params.get('school')||'')==='FRAH001'") && portal.includes("schoolCodeInput.readOnly=true") && portal.includes("schoolCodeInput.value='FRAH001'"), "The dedicated FRAH001 school link must prefill and lock its school code");
assert.ok(portal.includes("schoolCodeLock") && portal.includes("schoolCodeMemoryLabel.hidden=true"), "A locked school link must hide the editable school-code memory control");
assert.ok(portal.includes("errorStatus===429") && portal.includes("۱۵ دقیقه دیگر دوباره تلاش کنید"), "The login UI must distinguish rate limiting from invalid credentials");
assert.ok(portal.includes("رمز عبور صحیح نیست. اطلاعات ورود را بررسی کنید") && !portal.includes("چند دقیقه دیگر مجدد تلاش کنید با همان کد ملی بعنوان رمز"), "Invalid credentials must not tell users to retry their national code as a password");
assert.ok(login.includes("authErrorStatus === 429") && login.includes("}, 429)"), "The username-login Edge Function must preserve the auth provider's rate-limit status");
assert.ok(!login.includes("updateUserById") && !login.includes("admin.updateUserById"), "A failed login must never automatically reset a user's password");
assert.ok(edge.includes("const original = clean(raw)") && edge.includes("new Set<string>([original, value])"), "Recovery username lookup must match both stored and normalized Persian/Arabic digit representations");
assert.ok(edge.includes("findRecoverySchool(admin, schoolCode)") && edge.includes("normalizeSchoolCode(row.school_code) === schoolCode"), "Recovery must resolve legacy school-code representations using the same tenant-safe normalization as login");
assert.ok(portal.includes('catch(error){recoveryLayer.hidden=false;recoveryForm.hidden=false;recoveryStatus.textContent='), "Recovery failures must remain visible instead of hiding the dialog and its error");

assert.ok(portal.includes('id="recoveryForm"') && portal.includes('id="recoveryConfirmLayer"'), "Self recovery must have a form and a separate confirmation dialog");
assert.ok(portal.includes('id="confirmRecovery"') && portal.includes('id="dismissRecovery"') && portal.includes("تأیید و ادامه بازنشانی") && portal.includes("انصراف"), "The confirmation dialog must expose explicit confirm and cancel buttons");
assert.ok(portal.indexOf('id="confirmRecovery"') < portal.indexOf('functions/v1/password-recovery'), "The recovery request must be initiated only by the explicit confirmation handler");
assert.ok(portal.includes('if(roleId===\'manager\')') && portal.includes("بازنشانی رمز کاربران"), "Only the manager panel should expose the manager reset action");
assert.ok(portal.includes('id="managerResetConfirmLayer"') && portal.includes("manager_reset"), "Manager resets must have their own confirmation and server action");

assert.ok(edge.includes('action !== "self_recover" && action !== "manager_reset"'), "The Edge Function must explicitly gate supported actions");
assert.ok(edge.includes('school_memberships') && edge.includes('tenant_school_id'), "Recovery must be tenant- and membership-scoped");
assert.ok(edge.includes('password_recovery_attempts') && edge.includes('lookup_hash') && edge.includes('ip_hash'), "Recovery attempts must be rate-limited without storing raw identifiers");
assert.ok(edge.includes('reserve_password_recovery') && edge.includes('complete_password_recovery') && edge.includes('release_password_recovery'), "The one-time quota must use atomic reservation, completion, and release");
assert.ok(edge.includes('authClient.auth.getUser(accessToken)') && edge.includes('password_recovery_manager_audit') && edge.includes("targetMembership"), "Manager resets must verify the live manager session, active target membership, and write an audit record");
assert.ok(edge.includes('parent_children') && edge.includes('student_code') && edge.includes('account.phone') && edge.includes('account.national_code'), "Self recovery must verify role-specific stored identity data");
assert.ok(edge.includes('role === "teacher"') && edge.includes("normalizePhone(account.phone)") && edge.includes('.select("phone,mobile")') && edge.includes("matchingTeachers.length === 1"), "Teacher recovery must match the account phone to exactly one registered teacher record");
assert.ok(portal.includes('phoneRow.hidden=false') && portal.includes('phoneInput.required=true'), "Manager and deputy self-recovery must request the separately registered phone number");
assert.ok(portal.includes('registered_phone:staffPhone') && portal.includes('recoveryRole==="teacher"'), "Recovery must send the teacher phone or separate manager/deputy phone rather than duplicating one field");
assert.ok(edge.includes("normalizeNationalCode") && edge.includes('normalizeNationalCode(row.national_code) === accountNationalCode'), "Student recovery must compare normalized national codes within the selected school");
assert.ok(edge.includes('const nationalCodeValue = normalizeNationalCode(identityValue)') && edge.includes('normalizePhone(registeredPhone)'), "Manager and deputy recovery must verify national code and the separately submitted registered phone");

assert.ok(edge.includes('role === "manager" || role === "deputy"') && edge.includes('from("staff")') && edge.includes('.select("role,national_code,phone")') && edge.includes("normalizeNationalCode(account.national_code)") && portal.includes("شماره موبایل ثبت‌شده"), "Manager and deputy recovery must match the registered staff identity and phone");
assert.ok(portal.includes("برای این نقش، اطلاعات مستقل کافی برای بازیابی شخصی ثبت نشده است") && portal.includes("مدیر مجاز مدرسه می‌تواند رمز را بازنشانی کند"), "Roles without independent recovery data must be directed to an authorized manager");
assert.ok(!edge.includes('password_reset_email') && !edge.includes('recoverEmail'), "Recovery must not send email to placeholder addresses");

assert.ok(migration.includes("enable row level security"), "Recovery tables must have RLS enabled");
assert.ok(migration.includes("security definer") && migration.includes("set search_path = ''"), "Privileged quota RPCs must pin an empty search path");
assert.ok(migration.includes("revoke all on function public.reserve_password_recovery") && migration.includes("to service_role"), "Quota RPCs must be callable only by the service role");
assert.ok(migration.includes("password_recovery_manager_audit"), "Manager password changes must be audited");
assert.match(config, /\[functions\.password-recovery\]\s*verify_jwt = false/, "Unauthenticated self-recovery must be handled by its own server-side checks");

console.log("Password recovery static validation passed.");
