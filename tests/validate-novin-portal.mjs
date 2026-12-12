import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { Script } from "node:vm";

const html = readFileSync("portal.html", "utf8");
const landing = readFileSync("index.html", "utf8");
for (const role of ["manager", "deputy", "teacher", "parent", "student", "counselor"]) {
  assert.ok(landing.includes(`portal.html?step=login&role=${role}&school=FRAH001`), `The school-branded landing page must open the ${role} portal with the fixed FRAH001 school context`);
}
assert.ok(html.includes("تدوین هوشمند برنامه هفتگی") && html.includes("classroom/weekly-timetable-builder.html?v=20261118-manager-menu-1"), "Manager portal must expose and route the weekly timetable builder");
assert.ok(html.includes("selectedRole.id==='manager'&&name==='تدوین هوشمند برنامه هفتگی'") && html.includes("portalAuthUserRole!=='manager'"), "Weekly timetable builder navigation must require an authenticated manager session");
assert.ok(html.includes("async function restorePanelOrShowEntry()") && html.includes("openAuthenticatedPanel(panelRole,savedRole"), "Returning to step=panel must restore the authenticated user's role-specific panel");
assert.ok(html.includes("supabaseUrl+'/auth/v1/user'") && html.includes("sessionStorage.getItem('frahoosh_novin_access_token')"), "Panel restoration must validate the saved Supabase session before rendering the panel");
assert.ok(html.includes("educational_deputy:'deputy'") && html.includes("executive_deputy:'deputy'") && html.includes("pastoral_deputy:'deputy'"), "All deputy account roles must return to the shared deputy portal");
assert.ok(html.includes('id="exitConfirmLayer"') && html.includes('id="confirmExit"') && html.includes('id="cancelExit"'), "Logout must require confirmation in a centered modal dialog");
assert.ok(html.includes('location.replace(new URL("index.html",location.href).toString())') && html.includes('document.getElementById("confirmExit").addEventListener("click"'), "Confirmed logout must return to the branded main landing page");
assert.ok(html.includes("document.getElementById('home').onclick=showExitConfirmation"), "The in-panel logout button must open the confirmation modal");
assert.ok(html.includes("let step=params.get('step')||'home';") && html.includes("step=next;"), "The active portal step must track login-to-panel transitions so the back handler remains enabled after a fresh login");
assert.ok(html.includes('window.addEventListener("popstate",()=>{if(step!=="panel")return;showExitConfirmation();armPortalBackGuard();})'), "Using Android/browser Back from the authenticated panel must show the confirmation modal and re-arm the history guard");
assert.ok(html.includes("function armPortalBackGuard()") && html.includes("armPortalBackGuard();"), "The panel must arm its history guard on entry and after each Back event");

assert.ok(html.includes("/functions/v1/school-portal-login"), "Portal must use the school-code aware portal login function");
assert.ok(!html.includes("request-manager-password-recovery") && !html.includes('id="recoverPassword"') && !html.includes('step==="recover"'), "School portal must not expose email-based manager recovery");
const managerRecovery = readFileSync("supabase/functions/request-manager-password-recovery/index.ts", "utf8");
assert.ok(managerRecovery.includes("status: 410") && !managerRecovery.includes("/auth/v1/recover"), "Legacy email recovery endpoint must be disabled");
const managerResetAdminPage = readFileSync("platform-admin.html", "utf8");
assert.ok(managerResetAdminPage.includes('id="resetManagerPassword"') && managerResetAdminPage.includes("reset_school_manager_password"), "Authenticated platform admin must be able to reset a school manager password");
assert.ok(!managerResetAdminPage.includes("تغییر رمز اجباری"), "Platform admin reset UI must not force users to rotate a reset password on next login");
const platformManagement = readFileSync("supabase/functions/platform-management/index.ts", "utf8");
assert.ok(platformManagement.includes('action === "reset_school_manager_password"') && platformManagement.includes("platform_admins"), "Manager password reset must be protected by platform-admin authentication");
assert.ok(platformManagement.includes("owner_auth_user_id") && platformManagement.includes('.eq("role", "manager")') && platformManagement.includes('.eq("is_active", true)'), "Manager reset must target only the active owner-manager of the selected school");
assert.ok(platformManagement.includes("must_change_password: false") && platformManagement.includes("updateUserById(managerUserId"), "Platform-admin reset must allow immediate login with the reset credential");

assert.ok(html.includes('id="schoolCodeRow"') && html.includes('id="schoolCode"'), "Portal must collect a school code for every role");
assert.ok(html.includes("schoolCodeLock?\'FRAH001\':normalizeSchoolCode(schoolCodeInput.value)") && html.includes("schoolCodeLock?\'FRAH001\':document.getElementById(\'schoolCode\').value.trim()"), "Portal must submit the selected school code, or the fixed FRAH001 code in its dedicated link");
const schoolLogin = readFileSync("supabase/functions/school-portal-login/index.ts", "utf8");
const usernameLogin = readFileSync("supabase/functions/login-by-username/index.ts", "utf8");
const loginRpcMigration = readFileSync("supabase/migrations/20261212100000_aggregate_school_portal_login_lookups.sql", "utf8");
assert.ok(schoolLogin.includes("body?.school_code") && usernameLogin.includes("accountCandidates.find") && usernameLogin.includes("account.tenant_school_id === selectedSchoolId"), "School login must reuse the authenticated account profile resolved inside the selected school");
assert.ok(schoolLogin.includes('.eq("school_code", schoolCode)') && schoolLogin.includes('school.status !== "active"') && schoolLogin.includes('normalizeSchoolCode(row.school_code) === schoolCode'), "School login must resolve exact or normalized school codes and reject missing or inactive schools");
assert.ok(usernameLogin.includes('admin.rpc(\n        "resolve_school_portal_login"') && loginRpcMigration.includes("a.tenant_school_id = v_school_id") && loginRpcMigration.includes("st.tenant_school_id = p_school_id"), "Aggregated account and student roster lookups must remain restricted to the selected school");
assert.ok(usernameLogin.includes("requireActiveSubscription") && usernameLogin.includes("subscriptionActive ="), "School login must require an active school subscription");
assert.ok(usernameLogin.includes('p_auth_user_id: null') && usernameLogin.includes("p_auth_user_id: data.user.id") &&
  loginRpcMigration.includes("m.is_active = true") && loginRpcMigration.includes("ss.status in ('active', 'past_due')"),
  "The two RPC phases must preserve account ownership, active membership, and subscription checks");
assert.ok(html.includes("button.disabled=true;notice.textContent='';try{const authUrl=supabaseUrl+'/functions/v1/school-portal-login';"),
  "Login must not display a blocking authentication-wait message while the server validates credentials");
const schoolNameWithZwnj = "دبیرستان سردار شهید حاجی\u200cزاده ۲";
const schoolNameForDisplay = schoolNameWithZwnj.replace(/[\u200f\u202a-\u202e]/g, "").trim();
assert.equal(schoolNameForDisplay, schoolNameWithZwnj, "School login display name must preserve the Persian ZWNJ in حاجی‌زاده");
assert.ok(schoolLogin.includes('school_name: String(school.name ?? "").replace(/[\\u200f\\u202a-\\u202e]/g, "").trim()'), "School login must preserve the stored Persian school-name formatting");
const schoolNameNormalizerSource = html.match(/function normalizeSchoolDisplayName\(value\)\{[\s\S]*?\}/)?.[0];
assert.ok(schoolNameNormalizerSource, "Portal must normalize known school-name variants before display");
const normalizeSchoolDisplayName = new Function(schoolNameNormalizerSource + "; return normalizeSchoolDisplayName;")();
assert.equal(normalizeSchoolDisplayName("دبیرستان سردار شهید حاجیزاده ۲"), schoolNameWithZwnj, "Login must restore the ZWNJ and exact canonical school name when profile metadata is compacted");
assert.equal(normalizeSchoolDisplayName("دبیرستان سردار شهید حاجی‌زاده ۲"), schoolNameWithZwnj, "Canonical school name must remain unchanged");
assert.equal(normalizeSchoolDisplayName("مدرسه نمونه"), "مدرسه نمونه", "Other school names must not be rewritten");
assert.ok(html.includes("normalizeSchoolDisplayName(schoolName)"), "Fresh login must display the normalized school name");
assert.ok(html.includes("savedSchoolName,savedSchoolId") && html.includes("frahoosh_novin_school_id"), "Restored sessions must preserve the selected school context instead of reading stale user metadata");
assert.ok(!usernameLogin.includes("must_change_password") && !usernameLogin.includes("change_"), "Username login must never block any role for a forced first-login password change");
assert.ok(usernameLogin.includes("signInWithPassword") && usernameLogin.includes("session: data.session"), "Username login must return a session after valid credentials without a password-change step");
assert.ok(!schoolLogin.includes("loginResponse.status === 428") && !schoolLogin.includes("must_change_password: true"), "School portal login must not relay a forced first-login password gate");
const managerUsers = readFileSync("supabase/functions/admin-manage-users/index.ts", "utf8");
assert.ok(!usernameLogin.includes("change_teacher_initial_password"), "Teacher login must not require first-login password rotation");
assert.ok(!usernameLogin.includes("کد ملی حساب دبیر معتبر نیست"), "Teacher login must not depend on first-login password-change identity checks");
assert.ok(!usernameLogin.includes("newPassword === clean(account.data?.username)"), "Teacher login must not apply first-login new-password rules");
assert.ok(usernameLogin.includes('admin.rpc(\n        "resolve_school_portal_login"') &&
  usernameLogin.includes("accessContext?.account_authorized !== true") &&
  usernameLogin.includes("memberships.some((membership) =>") &&
  loginRpcMigration.includes("m.is_active = true"),
  "Teacher login must continue to require account ownership and active school membership through the restricted RPC");
assert.ok(html.includes("data.profile?.school_id") && html.includes("savedSchoolId"), "Portal must persist and restore the selected school ID");
assert.ok(managerUsers.includes("clean(body.school_id)") && managerUsers.includes('.eq("school_id", schoolId)') && managerUsers.includes('.eq("is_active", true)'), "Manager data APIs must validate the selected school against active manager membership");
const parentAdmin = managerUsers;
assert.ok(parentAdmin.includes("temporaryPassword = group.parentCode") && parentAdmin.includes("must_change_password: false"), "New parent accounts must be usable immediately with their issued school credentials");
assert.ok(parentAdmin.includes('action === "reset_parent_password"') && parentAdmin.includes("must_change_password: false"), "Manager parent resets must not force a subsequent password change");
assert.ok(parentAdmin.includes('action === "reset_student_accounts"') && parentAdmin.includes('"RESET_ALL_STUDENTS"'), "Manager-only bulk student reset must require explicit confirmation");
assert.ok(parentAdmin.includes('.eq("tenant_school_id", schoolId)') && parentAdmin.includes("must_change_password: false"), "Student accounts remain school-scoped and their issued credentials work immediately");
assert.ok(schoolLogin.includes("must_change_password: false") && schoolLogin.includes("login.user.app_metadata"), "Legacy forced-password markers are cleared after all portal checks for every role");
assert.ok(!usernameLogin.includes("must_change_password") && !schoolLogin.includes("status === 428"), "No role may be blocked by a first-login password reset marker");
assert.ok(!schoolLogin.includes("mustChangeParentPassword"), "Parent portal must not implement a mandatory first-login password-change gate");

assert.ok(usernameLogin.includes("selectedSchoolId") && usernameLogin.includes("p_school_id: selectedSchoolId") &&
  loginRpcMigration.includes("m.school_id = p_school_id") && loginRpcMigration.includes("m.is_active = true"),
  "All school logins must validate the selected school and active membership through the school-scoped RPC");
assert.ok(usernameLogin.includes("schoolCode") && usernameLogin.includes("selectedSchoolId"), "Login must remain scoped to the exact selected school");
assert.ok(usernameLogin.includes("roleAliasesByPortal") && usernameLogin.includes("requestedRoleAliases"), "Username resolution must continue to support role-specific account profiles");
assert.ok(!schoolLogin.includes("change_student_initial_password"), "School portal must not expose a student first-password change action");
assert.ok(!html.includes("change_manager_initial_password") && html.includes("requestedRole"), "Portal login must not expose a forced manager password-change step");
assert.ok(!html.includes("firstPasswordForm") && !html.includes("change_deputy_initial_password"), "Portal must not render a forced password-change form for any role");
assert.ok(!usernameLogin.includes("change_manager_initial_password"), "Manager login must not require initial password rotation");
assert.ok(!usernameLogin.includes("change_deputy_initial_password"), "Deputy login must not require initial password rotation");
assert.ok(!schoolLogin.includes("change_deputy_initial_password"), "School portal must not relay forced deputy password-change actions");
const usersPage = readFileSync("users.html", "utf8");
assert.ok(usersPage.includes('id="resetAllStudentAccounts"') && usersPage.includes('action:"reset_student_accounts"'), "Manager user page must expose the confirmed bulk student reset control");

for (const file of ["supabase/functions/parent-management/index.ts", "supabase/functions/parent-meetings/index.ts", "supabase/functions/family-education/index.ts"]) {
  const source = readFileSync(file, "utf8");
  assert.ok(!source.includes("must_change_password"), file + " must not block parent services based on a legacy password marker");
}
const parentGateMigration = readFileSync("supabase/migrations/20261107133000_enforce_parent_first_login_password_change.sql", "utf8");
assert.ok(parentGateMigration.includes("auth.users") && parentGateMigration.includes("raw_app_meta_data"), "RLS must check the current server-side Auth metadata, including already-issued tokens");
assert.ok(parentGateMigration.includes("account_settings_authenticated_select") && parentGateMigration.includes("frahoosh_current_parent_matches"), "RLS must block both direct profile joins and helper-based parent access");
assert.ok(html.includes("sb_publishable_"), "Portal must use a public Supabase publishable key");
assert.ok(!html.includes("frahoosh-live-classroom-edge.mard7946.workers.dev"), "Portal must not call the legacy classroom Worker");
assert.ok(!html.includes("sso-ticket"), "Portal must not request legacy classroom SSO tickets");
assert.ok(!html.includes("new URL('classroom.html'"), "Portal must not bypass the new classroom's authenticated room access");
assert.ok(html.includes("data.profile.available_roles.includes('teacher')"), "Dual-role deputy accounts must be offered the teacher choice after deputy login");
assert.ok(html.includes("openAuthenticatedPanel('deputy','deputy')") && html.includes("openAuthenticatedPanel('teacher','teacher')"), "Deputy and teacher choices must activate separate session roles");
assert.ok(html.includes("sessionStorage.setItem('frahoosh_novin_role',effectiveRole)"), "The selected role must be stored for the authenticated session");
const classroomAuthorize = readFileSync("supabase/functions/classroom-authorize/index.ts", "utf8");
assert.ok(classroomAuthorize.includes('.from("school_memberships")') && classroomAuthorize.includes("hasTeacherMembership"), "Classroom authorization must verify an active teacher membership on the server");
assert.ok(classroomAuthorize.includes('requestedRole === "teacher"') && classroomAuthorize.includes('role = "teacher"'), "Classroom authorization must honor a validated secondary teacher role");
assert.ok(classroomAuthorize.includes("teacher_id,teacher_name,teacher_username") && classroomAuthorize.includes("Number(entry.teacher_id) === teacherId"), "Teacher timetable lookup must use the linked teacher record ID");
const classroomManagement = readFileSync("supabase/functions/classroom-management/index.ts", "utf8");
assert.ok(classroomManagement.includes('.from("school_memberships")') && classroomManagement.includes("body.active_role"), "Classroom management must validate the selected role against active memberships");
assert.ok(classroomManagement.includes('requestedRole === "teacher" && role !== "teacher"'), "Classroom management must reject an unverified secondary teacher role");
const returnHelper = readFileSync("panel-return.js", "utf8");
assert.ok(returnHelper.includes("frahoosh_novin_role") && returnHelper.includes("portal.html"), "Shared return helper must preserve the signed-in role and resolve the portal path");
// The classroom entry pages are intentionally pinned to the Dec 4 baseline in this rollback.
const classroomManagementPage = readFileSync("classroom/management.html", "utf8");
assert.ok(classroomManagementPage.includes("active_role:role"), "Classroom management requests must carry the selected role");


const scripts = [...html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1]).filter(source => source.trim());
assert.ok(scripts.length > 0, "Portal must contain its interactive script");
for (const [index, source] of scripts.entries()) {
  try { new Script(source, { filename: `portal-inline-${index + 1}.js` }); }
  catch (error) { console.error("Portal inline script syntax failure:", error); throw error; }
}
for (const role of ["manager", "deputy", "teacher", "parent", "student", "counselor"]) {
  assert.ok(html.includes("id:'" + role + "'"), "Missing portal role: " + role);
}
const platformAdminPage = readFileSync("platform-admin.html", "utf8");
assert.ok(platformAdminPage.includes('id="platformLoginForm"'), "Platform admin page must provide its own login form");
assert.ok(platformAdminPage.includes('/functions/v1/login-by-username'), "Platform admin page must authenticate directly without depending on a school portal tab");
assert.ok(platformAdminPage.includes('body:JSON.stringify({username:$("platformUsername").value.trim(),password:$("platformPassword").value})'), "Platform admin login must authenticate credentials without forcing a school-manager role");
assert.ok(platformAdminPage.includes('sessionStorage.setItem("frahoosh_novin_access_token",token)'), "Platform admin login must retain the token in the same origin session");
assert.ok(platformAdminPage.includes('platformLogin").hidden=true'), "Platform admin page must hide the login form only after successful authorization");
const platformFunction = readFileSync("supabase/functions/platform-management/index.ts", "utf8");
assert.ok(platformFunction.includes('.from("platform_admins")') && platformFunction.includes('.eq("auth_user_id", auth.user.id)'), "Platform management API must independently enforce platform-admin membership");
const platformScripts = [...platformAdminPage.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
assert.ok(platformScripts.length > 0, "Platform admin page must contain its interactive script");
for (const source of platformScripts) assert.doesNotThrow(() => new Function(source), "Platform admin script must have valid JavaScript syntax");
console.log("Platform admin checks passed: direct login, token handling, server-side allowlist, and JavaScript syntax.");

console.log("Novin portal checks passed: JavaScript syntax, six roles, Supabase auth, no legacy classroom dependency.");

const settings = readFileSync("settings.html", "utf8");
assert.ok(html.includes("location.href='settings.html'"), "Manager settings tile must open the operational settings page");
assert.ok(settings.includes("/functions/v1/school-settings"), "Settings page must use the protected Supabase settings function");
assert.ok(settings.includes('role!=="manager"'), "Settings page must block non-manager roles");
assert.ok(settings.includes("مدیریت سرور بیرونی"), "Settings page must include external server management");
assert.ok(!settings.includes("service_role"), "Settings page must not expose a service-role key");
const settingsScripts = [...settings.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map(match => match[1]).filter(source => source.trim());
assert.ok(settingsScripts.length > 0, "Settings page must contain its interactive script");
for (const source of settingsScripts) {
  assert.doesNotThrow(() => new Function(source), "Settings page script must have valid JavaScript syntax");
}
console.log("Settings checks passed: manager-only routing, protected API, external server registry, and JavaScript syntax.");

const reports = readFileSync("reports.html", "utf8");
assert.ok(html.includes("location.href='reports.html?role='"), "Manager/deputy report tile must open the operational reports page");
assert.ok(reports.includes("/functions/v1/school-reports"), "Reports page must use the protected reports API");
assert.ok(reports.includes("حضور و غیاب") && reports.includes("نمرات ثبت‌شده") && reports.includes("گزارش انضباطی"), "Reports page must include attendance, grades, and discipline reports");
assert.ok(reports.includes("خروجی Excel (CSV)") && reports.includes("چاپ / ذخیره PDF"), "Reports page must provide spreadsheet and PDF print exports");
assert.ok(reports.includes("frahoosh_novin_access_token"), "Reports page must use the authenticated session token");
assert.ok(!reports.includes(".insert(") && !reports.includes(".update(") && !reports.includes(".delete("), "Reports page must remain read-only");
const reportScripts = [...reports.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
assert.ok(reportScripts.length > 0, "Reports page must contain its interactive script");
for (const source of reportScripts) assert.doesNotThrow(() => new Function(source), "Reports page script must have valid JavaScript syntax");
console.log("Reports checks passed: protected API, attendance/grades/discipline, exports, read-only behavior, and JavaScript syntax.");


const financePage = readFileSync("finance.html", "utf8");
const financeScripts = financePage.split("<script>").slice(1).map(part => part.split("</script>")[0]).filter(source => source.trim());
assert.ok(financeScripts.length > 0, "Finance page must contain its operational script");
for (const source of financeScripts) assert.doesNotThrow(() => new Function(source), "Finance script must have valid JavaScript syntax");
assert.ok(financePage.includes("async function apiAll(path,pageSize=1000)") && !financePage.includes("finance_vouchers?select=*&order=created_at.desc&limit=500"), "Finance reports must page through the complete ledger instead of silently truncating at fixed limits");
assert.ok(financePage.includes("rpc/finance_create_voucher_draft") && financePage.includes("p_lines:lines.map"), "Voucher header and journal lines must be created through one atomic server transaction");
assert.ok(financePage.includes("rpc/finance_post_voucher"), "Final posting must use the server-side balance validation RPC");
assert.ok(financePage.includes("file.name.replace(/[^A-Za-z0-9._-]/g,'_')"), "Finance attachment names must be normalized before using them in private storage paths");
assert.ok(financePage.includes("پیش‌نویس شماره ") && financePage.includes("ثبت قطعی انجام نشد"), "The UI must distinguish a saved draft from a failed final posting");
const financeMigration = readFileSync("supabase/migrations/20261107150000_atomic_finance_voucher_creation.sql", "utf8");
assert.ok(financeMigration.includes("finance_create_voucher_draft") && financeMigration.includes("security invoker"), "Atomic voucher creation must execute with the authenticated user's RLS permissions");
assert.ok(financeMigration.includes("frahoosh_current_school_id") && financeMigration.includes("frahoosh_current_role"), "Atomic voucher creation must enforce school and accounting role scope");
assert.ok(financeMigration.includes("v_debit <> v_credit") && financeMigration.includes("finance_voucher_lines"), "Atomic voucher creation must validate balance and persist all journal lines in one transaction");
assert.ok(financeMigration.includes("students s") && financeMigration.includes("s.tenant_school_id=v_school"), "Student-linked lines must validate the student belongs to the authenticated school");

const bulletinPage = readFileSync("bulletin.html", "utf8");
const userAdminPage = readFileSync("users.html", "utf8");
const userAdminFunction = readFileSync("supabase/functions/admin-manage-users/index.ts", "utf8");
const usernameLoginFunction = readFileSync("supabase/functions/login-by-username/index.ts", "utf8");
const schoolPortalLoginFunction = readFileSync("supabase/functions/school-portal-login/index.ts", "utf8");
assert.ok(userAdminPage.includes('id="createCounselor"') && userAdminPage.includes('action:"create_counselor"'), "Manager must be able to create a counselor account from user administration");
assert.ok(userAdminFunction.includes('action === "create_counselor"') && userAdminFunction.includes('role: "advisor"') && userAdminFunction.includes('role: "advisor", is_active: true'), "Counselor creation must persist an advisor account and active school membership");
assert.ok(userAdminFunction.includes("must_change_password: false") && userAdminFunction.includes("tenant_school_id: schoolId"), "New counselor credentials must be school-scoped and immediately usable");
assert.ok(!usernameLoginFunction.includes("change_counselor_initial_password") && usernameLoginFunction.includes("signInWithPassword"), "Counselor login must not enforce first-login password change");
assert.ok(!schoolPortalLoginFunction.includes("change_counselor_initial_password"), "School portal must not pass through counselor password-change actions");
const counselingPage = readFileSync("counseling.html", "utf8");
const examPage = readFileSync("exam-center.html", "utf8");
assert.ok(financePage.includes("frahooshReturnToPanel('manager')"), "Finance back button must return to the manager panel");
assert.ok(bulletinPage.includes("frahooshReturnToPanel(role||'manager')"), "Bulletin back button must preserve the signed-in role");
assert.ok(userAdminPage.includes("frahooshReturnToPanel('manager')"), "User administration back button must return to the manager panel");
assert.ok(counselingPage.includes("frahooshReturnToPanel('counselor')"), "Counseling back button must preserve the signed-in role");
assert.ok(examPage.includes("frahooshReturnToPanel('teacher')"), "Exam center back button must preserve the signed-in role");
const parentPage = readFileSync("parent-management.html", "utf8");
const parentFunction = readFileSync("supabase/functions/parent-management/index.ts", "utf8");
assert.ok(html.includes("const parentTabs={") && html.includes("'درخواست انجمن اولیا و مربیان':'associations'"), "Parent menu entries must route to their matching operational tabs");
assert.ok(html.includes("location.href='parent-meetings.html?v=20261030-2'"), "Parent meetings must route to the operational request form with cache refresh");
assert.ok(html.includes("'درخواست انجمن اولیا و مربیان':'associations'"), "Parent association menu must route to its request form");
assert.ok(html.includes("'آموزش خانواده':'family'") && html.includes("parent-management.html?tab=family"), "Parent and manager portals must open the family education tab");

assert.ok(parentPage.includes("new URLSearchParams(location.search).get('tab')||'files'"), "Parent management must read the requested tab from the URL");
assert.ok(parentPage.includes("activateTab(requestedTab)"), "Parent management must activate the requested tab on load");
assert.ok(parentPage.includes("Boolean(s.class_name)&&x.class_name===s.class_name"), "Class-level assignments must be scoped to the selected child's class");
assert.ok(parentPage.includes("d.schedule.filter(x=>x.class_name===s.class_name)"), "Weekly schedule must be scoped to the selected child's class");
assert.ok(parentPage.includes("Boolean(s&&s.grade)&&x.grade===s.grade"), "Exams must be scoped to the selected child's grade");
assert.ok(parentPage.includes("Boolean(s)&&+x.student_id===+s.id"), "Payments must be scoped to the selected child");
assert.ok(parentFunction.includes('.from("parent_children").select("parent_username,student_id")') && parentFunction.includes(".limit(3000)") && parentFunction.includes("allLinks.filter") && parentFunction.includes("normalizeIdentity(link.parent_username)") && parentFunction.includes("Number(x.student_id)"), "Parent-child lookup must normalize identities and retain every linked child");
assert.ok(parentFunction.includes("const safeAssignments=") && parentFunction.includes("assignments:safeAssignments"), "The Edge Function must filter class-level assignments to linked child classes");
const parentScripts = [...parentPage.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
assert.ok(parentScripts.length > 0, "Parent management page must contain its operational script");
for (const source of parentScripts) assert.doesNotThrow(() => new Function(source), "Parent management script must have valid JavaScript syntax");
console.log("Parent panel checks passed: routes, tab selection, selected-child scoping, multi-child links, assignment privacy, and JavaScript syntax.");

const meetingPage = readFileSync("parent-meetings.html", "utf8");
assert.ok(meetingPage.includes("call('context')"), "Meeting form must use authenticated server context");
assert.ok(meetingPage.includes('id="parentForm"'), "Meeting request form must remain present");
assert.ok(parentPage.includes('id="associationRequestForm"'), "Parent portal must provide an association request form");
assert.ok(parentPage.includes("create_association") && parentPage.includes("associationRequests"), "Parent portal must submit and display association requests");
assert.ok(parentFunction.includes('action==="create_association"') && parentFunction.includes('parent_association_requests'), "Parent API must securely persist association requests");
assert.ok(parentFunction.includes('action==="review_association"'), "Manager must be able to review association requests");


const publishWorkflow = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");
assert.ok(publishWorkflow.includes("- 'directory.html'"), "Changes to directory.html must trigger GitHub Pages deployment");
assert.ok(publishWorkflow.includes("bulletin.html directory.html counseling.html exam-center.html exam-entry-cards.html exam-planner.html _site/"), "GitHub Pages artifact must include directory.html");
assert.ok(readFileSync("directory.html", "utf8").includes("دبیران و کارکنان"), "Staff directory page must exist in the repository");
const directory = readFileSync("directory.html", "utf8");
assert.ok(directory.includes("/rest/v1/teacher_classes?"), "Directory must read teacher assignments from Supabase REST");
assert.ok(directory.includes("tenant_school_id=eq.'+SCHOOL_ID") && directory.includes("&active=eq.1"), "Teacher assignments must be restricted to the active school and active rows");
assert.ok(directory.includes("'Authorization':'Bearer '+token") && directory.includes("'apikey':SUPABASE_KEY"), "Teacher assignment requests must use the signed-in user's token and public key");
assert.ok(directory.includes("assignmentMap.get(Number(p.id))"), "Teacher assignments must be joined to profiles by teacher ID");
assert.ok(directory.includes("const classKey=p=>String(p.grade||'پایه ثبت نشده').trim()+'::'"), "Student classes must be grouped by both grade and class name");
const directoryScripts = [...directory.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
assert.ok(directoryScripts.length > 0, "Directory must contain its interactive script");
for (const source of directoryScripts) assert.doesNotThrow(() => new Function(source), "Directory script must have valid JavaScript syntax");
console.log("Staff directory deployment checks passed: trigger, published artifact, and page source.");


const parentInvitationsPage = readFileSync("parent-invitations.html", "utf8");
assert.ok(html.includes("دعوت‌نامه‌های من") && html.includes("parent-invitations.html?v="), "Parent portal must expose a separate invitation inbox");
assert.ok(publishWorkflow.includes("- 'parent-invitations.html'") && publishWorkflow.includes("parent-invitations.html"), "GitHub Pages must trigger on and publish the standalone parent invitation page");
assert.ok(parentPage.includes("دعوت‌نامه‌ها در صفحه مستقل «دعوت‌نامه‌های من»") && parentPage.includes("const rows=role==='manager'?(d.familyInvitations||[]):[]"), "Parent family education tab must not render invitations");
assert.ok(parentInvitationsPage.includes("action:'list'") && parentInvitationsPage.includes("action:'respond'") && parentInvitationsPage.includes("approval_status==='approved'"), "Standalone parent invitation page must list only approved invitations and submit parent responses");
const parentInvitationsScripts = parentInvitationsPage.split("<script>").slice(1).map(part => part.split("</script>")[0]).filter(source => source.trim());
assert.ok(parentInvitationsScripts.length > 0, "Standalone parent invitation page must contain its operational script");
for (const source of parentInvitationsScripts) assert.doesNotThrow(() => new Function(source), "Standalone parent invitation script must have valid JavaScript syntax");

const invitationReviewPage = readFileSync("family-invitations-review.html", "utf8");
const invitationReviewWorkflow = readFileSync(".github/workflows/publish-six-icon-portal.yml", "utf8");
assert.ok(html.includes("تأیید دعوت‌نامه‌های اولیا") && html.includes("family-invitations-review.html?v="), "Manager portal must expose and route to parent invitation approvals");
assert.ok(invitationReviewWorkflow.includes("- 'family-invitations-review.html'") && invitationReviewWorkflow.includes("family-invitations-review.html") && invitationReviewWorkflow.includes("_site/"), "GitHub Pages must trigger on and publish the manager invitation review page");
assert.ok(invitationReviewPage.includes("action:'review'") && invitationReviewPage.includes("batch_id,status,manager_note"), "Manager review page must submit batch-level approval decisions");
assert.ok(invitationReviewPage.includes("role!=='manager'") && invitationReviewPage.includes("data-filter"), "Manager review page must enforce the manager session and provide status filters");
const invitationReviewScripts = invitationReviewPage.split("<script>").slice(1).map(part => part.split("</script>")[0]).filter(source => source.trim());
assert.ok(invitationReviewScripts.length > 0, "Manager invitation review page must contain its application script");
for (const source of invitationReviewScripts) assert.doesNotThrow(() => new Function(source), "Manager invitation review script must have valid JavaScript syntax");

const counselorPage = readFileSync("counseling.html", "utf8");
assert.ok(html.includes("location.href='counseling.html?tab='"), "Counselor page must open on the portal origin so sessionStorage is shared");
assert.ok(html.includes("'هدایت تحصیلی'") && html.includes("'هدایت تحصیلی':'guidance'"), "Counselor portal must expose and route the guidance counseling module");
assert.ok(counselorPage.includes("get('tab')==='guidance'") && counselorPage.includes("openModule('guidance')"), "Guidance route must open the guidance module after the counselor selects a student");
assert.ok(!html.includes("raw.githack.com/mard7946-dev/amoozesh-hooshmand-novin-frahoosh/main/counseling.html"), "Counselor route must not cross origins and lose the session token");
assert.ok(counselorPage.includes('name="event_weekday"') && counselorPage.includes('name="event_date_shamsi"') && counselorPage.includes('name="title"'), "Counselor invitation form must collect weekday, date, and subject");
assert.ok(counselorPage.includes("approval_status") && counselorPage.includes("در انتظار تأیید مدیر"), "Counselor must see that invitations await manager approval");
const counselorScripts = [...counselorPage.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
for (const source of counselorScripts) assert.doesNotThrow(() => new Function(source), "Counselor page script must have valid JavaScript syntax");
assert.ok(parentPage.includes("data-family-review") && parentPage.includes("action:'review'"), "Manager must be able to approve or reject family invitations");
assert.ok(parentPage.includes("تأیید و انتشار برای اولیا"), "Manager approval must publish the invitation for parents");
const familyFunction = readFileSync("supabase/functions/family-education/index.ts", "utf8");
assert.ok(familyFunction.includes('action === "review"') && familyFunction.includes('approval_status: status'), "Family education API must persist manager approval");
assert.ok(familyFunction.includes('.eq("approval_status", "approved")'), "Parents must only receive manager-approved invitations");
const familyMigration = readFileSync("supabase/migrations/20261030140000_family_invitation_manager_approval.sql", "utf8");
assert.ok(familyMigration.includes("approval_status") && familyMigration.includes("event_weekday"), "Family invitation migration must add approval and weekday fields");
assert.ok(familyFunction.includes("student_id: studentRecord?.id ?? null") && familyFunction.includes(".eq(\"role\", \"parent\")"), "Counselor invitation must support sending to every parent account without selecting a student");
const audienceMigration = readFileSync("supabase/migrations/20261030143000_family_invitation_schoolwide_audience.sql", "utf8");
assert.ok(audienceMigration.includes("alter column student_id drop not null"), "School-wide invitations must not require a single student");
const batchMigration = readFileSync("supabase/migrations/20261030150000_family_invitation_batch_approval.sql", "utf8");
assert.ok(batchMigration.includes("invitation_batch_id") && parentPage.includes("recipient_count") && parentPage.includes("batch_id:batchId"), "Manager must approve one grouped invitation for all parent recipients");
assert.ok(familyFunction.includes("invitation_batch_id: invitationBatchId"), "Every recipient copy must share one approval batch");

assert.ok(parentPage.includes('id="familySendForm"') && parentPage.includes('id="familyAudience"'), "Manager family education tab must provide a real group invitation form and audience selector");
assert.ok(parentPage.includes('id="familyClass"') && parentPage.includes("اولیای یک کلاس مشخص"), "Manager must be able to select a specific class for parent invitations");
assert.ok(parentPage.includes("action:'create',audience,class_name:audience==='class'?className:null"), "Family education form must submit the selected audience and class to the protected API");
assert.ok(parentPage.includes("دعوت‌نامه برای '+x.count+' شناسه ولی ثبت شد"), "Family education UI must report the actual recipient count");
assert.ok(familyFunction.includes('audience === "all"') && familyFunction.includes('audience === "class"'), "Family education API must support school-wide and class-wide audiences");
assert.ok(familyFunction.includes('.eq("class_name", className)') && familyFunction.includes('.in("student_id", studentIds)'), "Class-wide invitations must resolve only parents linked to students in the selected class");
assert.ok(familyFunction.includes('.eq("is_active", true)') && familyFunction.includes('.eq("role", "parent")'), "Bulk invitations must only target active parent memberships");
assert.ok(familyFunction.includes('studentName = "اولیای کلاس " + className'), "Class-wide invitations must preserve the selected class as the audience label");
assert.ok(familyFunction.includes('approval_status: isManager ? "approved" : "pending"') && familyFunction.includes("manager_reviewed_by: isManager ? authData.user.id : null"), "Manager-created invitations must publish immediately while counselor invitations remain pending review");
assert.ok(parentPage.includes("x.approval_status==='approved'?'دعوت‌نامه برای '"), "Manager UI must confirm immediate publication separately from counselor approval");
assert.ok(publishWorkflow.includes("- 'counseling.html'") && publishWorkflow.includes("directory.html counseling.html exam-center.html exam-entry-cards.html exam-planner.html _site/"), "GitHub Pages must publish the counselor page");
console.log("Counselor invitations checks passed: same-origin session, weekday/date/subject, manager approval, parent visibility, and publication.");

const examsPage = readFileSync("exam-center.html", "utf8");
assert.ok(html.includes("آزمون‌های مستقل") && html.includes("location.href='exam-center.html?v=20261030-1'"), "Teacher and student portals must route to the independent exam center");
assert.ok(publishWorkflow.includes("- 'exam-center.html'") && publishWorkflow.includes("counseling.html exam-center.html exam-entry-cards.html exam-planner.html _site/"), "GitHub Pages must publish the independent exam center");
assert.ok(examsPage.includes("functions/v1/assessment-center"), "Independent exam page must use its dedicated backend function");
for (const feature of ["جای خالی", "تستی / چهارگزینه‌ای", "صحیح و غلط", "پاسخ کوتاه", "پاسخ تشریحی", "ترتیب سؤال", "زمان اختصاصی سؤال", "نمایش گروهی"]) {
  assert.ok(examsPage.includes(feature), "Independent exam center missing feature: " + feature);
}
assert.ok(examsPage.includes("data-symbol") && examsPage.includes("data-shape"), "Question editor must provide math symbols and geometric shapes");
assert.ok(examsPage.includes("functions/v1/assessment-center") && examsPage.includes("create_exam"), "Independent exam page must call its dedicated create action");
const examScripts = examsPage.split("<script>").slice(1).map(part => part.split("</script>")[0]).filter(source => source.trim());
assert.ok(examScripts.length > 0, "Independent exam page must contain its application script");
for (const source of examScripts) assert.doesNotThrow(() => new Function(source), "Independent exam page script must have valid JavaScript syntax");
const assessmentFunction = readFileSync("supabase/functions/assessment-center/index.ts", "utf8");
assert.ok(assessmentFunction.includes('action === "create_exam"') && assessmentFunction.includes('action === "start_exam"') && assessmentFunction.includes('action === "submit_exam"'), "Assessment API must support authoring, starting, and submitting exams");
assert.ok(assessmentFunction.includes('.eq("teacher_id", teacher.id)') && assessmentFunction.includes("classAllowed"), "Assessment API must restrict teachers to their own assigned classes");
assert.ok(assessmentFunction.includes('.from("school_memberships")') && assessmentFunction.includes('.eq("is_active", true)') && assessmentFunction.includes("expectedMembershipRoles"), "Assessment API must require an active membership with the matching school role");
const classroomLoginFunction = readFileSync("supabase/functions/classroom-login/index.ts", "utf8");
assert.ok(classroomLoginFunction.includes('.from("school_memberships")') && classroomLoginFunction.includes('.eq("is_active", true)'), "Legacy classroom login must reject users without an active school membership");
assert.ok(classroomLoginFunction.includes('.eq("tenant_school_id", profile.tenant_school_id)'), "Classroom student lookup must remain scoped to the authenticated user's school");

const assessmentMigration = readFileSync("supabase/migrations/20261030160000_independent_assessment_builder.sql", "utf8");
for (const table of ["assessment_exams", "assessment_questions", "assessment_attempts", "assessment_answers"]) {
  assert.ok(assessmentMigration.includes("public." + table), "Assessment migration missing table: " + table);
}
assert.ok(assessmentMigration.includes("enable row level security") && assessmentMigration.includes("to service_role"), "Assessment tables must be RLS-protected and server-only");
console.log("Independent assessment checks passed: separate teacher/student routing, dedicated schema/API, question types, math/geometry tools, timing and JavaScript syntax.");


const homePage = readFileSync("index.html", "utf8");
const aboutPage = readFileSync("about.html", "utf8");
assert.ok(homePage.includes('href="about.html"') && homePage.includes("درباره برنامه فراهوش"), "Home page must link to the About page");
assert.ok(aboutPage.includes("حسن مردانه جهان‌تیغ") && aboutPage.includes("۱۴۰۵"), "About page must identify the creator and production year");
assert.ok(aboutPage.includes("build-info.json") && aboutPage.includes("commit") && aboutPage.includes("built_at"), "About page must display the generated release/build identifier and build date");
const aboutScripts = [...aboutPage.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
assert.ok(aboutScripts.length > 0, "About page must contain its dynamic version script");
for (const source of aboutScripts) assert.doesNotThrow(() => new Function(source), "About page script must have valid JavaScript syntax");
assert.ok(publishWorkflow.includes("- 'about.html'") && publishWorkflow.includes("- 'finance.html'"), "About and finance page changes must trigger GitHub Pages deployment");
assert.ok(publishWorkflow.includes("cp finance.html cashbook.html about.html _site/"), "GitHub Pages artifact must include the finance and About pages");
assert.ok(publishWorkflow.includes("build-info.json"), "GitHub Pages build must generate real release metadata");
assert.ok(readFileSync("finance.html", "utf8").includes("دفتر مالی و حسابداری مدرسه"), "Finance page must remain present in the source repository");
console.log("About and finance deployment checks passed: home route, creator/year, generated build metadata, artifact inclusion, and JavaScript syntax.");


const teacherClassroomPage = readFileSync("classroom/management.html", "utf8");
assert.ok(teacherClassroomPage.includes('id="teacherDailyButton"') && teacherClassroomPage.includes('id="teacherWeeklyButton"'), "Teacher class home must expose separate daily and weekly schedule actions");
assert.ok(teacherClassroomPage.includes("classroom-authorize") && teacherClassroomPage.includes("active_role:'teacher'"), "Teacher schedule must be loaded from the authenticated classroom authorization endpoint");
assert.ok(teacherClassroomPage.includes("entry.is_active===true") && teacherClassroomPage.includes("entry.day_enabled!==true"), "Daily entry must be enabled only when server authorization confirms the active time slot and management activation");
assert.ok(teacherClassroomPage.includes("schedule_entry_id") && teacherClassroomPage.includes("room_id"), "Daily entry must pass the exact room and schedule entry to classroom authorization");
assert.ok(teacherClassroomPage.includes("function renderTeacherWeekly()") && teacherClassroomPage.includes("teacherWeekdays.map(day=>"), "Weekly view must display the full school week by weekday");
const teacherPageScripts = [...teacherClassroomPage.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(source => source.trim());
assert.ok(teacherPageScripts.length > 0, "Teacher classroom page must contain its operational script");
for (const source of teacherPageScripts) assert.doesNotThrow(() => new Function(source), "Teacher classroom page script must have valid JavaScript syntax");
console.log("Teacher classroom schedule checks passed: daily/weekly views, server-authorized active slots, exact room routing, and JavaScript syntax.");


const academicReviewPage = readFileSync("academic-review.html", "utf8");
const classroomManagementFunction = readFileSync("supabase/functions/classroom-management/index.ts", "utf8");
const parentManagementFunction = readFileSync("supabase/functions/parent-management/index.ts", "utf8");
const studentModulePage = readFileSync("student-module.html", "utf8");
const parentPanelPage = readFileSync("parent-management.html", "utf8");
assert.ok(classroomManagementFunction.includes("membershipRoles.has(norm(value))"), "Student portal API must require active membership in the same school");
const studentSummaryBlock = classroomManagementFunction.slice(
  classroomManagementFunction.indexOf('if (action === "student_academic_summary") {'),
  classroomManagementFunction.indexOf('if (action === "discipline_review") {')
);
for (const tableName of ['from("attendance")', 'from("discipline_records")', 'from("assignments")', 'from("assignment_submissions")']) {
  assert.ok(studentSummaryBlock.includes(tableName), "Student portal API must read " + tableName);
}
assert.ok(!studentSummaryBlock.includes('.eq("manager_released", 1)'), "Student portal must show newly recorded grades with their release state");
assert.ok(studentSummaryBlock.includes('.eq("tenant_school_id", school)') && studentSummaryBlock.includes('.eq("student_id", student.id)'), "Student portal queries must remain scoped to the current school and student");
assert.ok(parentManagementFunction.includes('assignmentSubmissions:assignmentSubmissions.data??[]'), "Parent API must return submission states only for linked children");
assert.ok(parentPanelPage.includes("assignmentSubmissions||[]"), "Parent panel must show child assignment completion state");
assert.ok(parentPanelPage.includes("function needsManagerRelease(x)") && parentPanelPage.includes("filter(x=>!needsManagerRelease(x)||Number(x.manager_released)===1)"), "Parent panel must show ordinary grades immediately and hide unpublished continuous/final grades");
assert.ok(!parentPanelPage.includes("ثبت‌شده؛ در انتظار بررسی"), "Parent panel must not reveal unpublished continuous/final grade status");
assert.ok(studentModulePage.includes("needsManagerRelease=x=>") && studentModulePage.includes(".filter(x=>!needsManagerRelease(x)||Number(x.manager_released)===1)"), "Student panel must show ordinary grades immediately and only released continuous/final grades");
const studentModuleScript = studentModulePage.split("<script>")[1]?.split("</script>")[0] ?? "";
assert.ok(studentModuleScript.trim(), "Student module page must contain its operational script");
assert.doesNotThrow(() => new Function(studentModuleScript), "Student module page script must have valid JavaScript syntax");
for (const moduleName of ["غیبت", "نمره", "انضباط", "تکلیف"]) {
  assert.ok(studentModulePage.includes("selected==='" + moduleName + "'"), "Student module must render " + moduleName);
}
assert.ok(academicReviewPage.includes("academic_review_list") && academicReviewPage.includes("academic_review"), "Academic review page must load and submit real review actions");
assert.ok(academicReviewPage.includes("attendance") && academicReviewPage.includes("grade") && academicReviewPage.includes("discipline"), "Academic review page must expose all three review queues");
assert.ok(classroomManagementFunction.includes('action === "academic_review_list"') && classroomManagementFunction.includes('action === "academic_review"'), "Classroom API must implement authenticated academic review list and decision actions");
assert.ok(classroomManagementFunction.includes('eq("approval_status","pending")') && classroomManagementFunction.includes('or("manager_released.eq.0,manager_released.is.null")') && classroomManagementFunction.includes('eq("status","pending")'), "Review queues must include pending attendance, unreleased grades, and pending discipline");
assert.ok(classroomManagementFunction.includes("attendance: [], grades: [], discipline: [], direct_publication: true") && classroomManagementFunction.includes("isManagerApprovalRequiredForGrade"), "Teacher-entered daily records are published directly while continuous/final grade publication remains manager-controlled");
assert.ok(classroomManagementFunction.includes("if (!manager) return reply({message:\"انتشار نمرات مستمر و پایانی فقط با مجوز مدیر امکان‌پذیر است.\"},403)") && classroomManagementFunction.includes("!isManagerApprovalRequiredForGrade(gradeForReview)"), "Server must restrict publication decisions to managers and continuous/final grades");
const parentAttendanceQuery = parentManagementFunction.split("\n").find(line => line.includes('from("attendance")'));
const parentGradeQuery = parentManagementFunction.split("\n").find(line => line.includes('from("student_grades")'));
const parentDisciplineQuery = parentManagementFunction.split("\n").find(line => line.includes('from("discipline_records")'));
assert.ok(parentAttendanceQuery && !parentAttendanceQuery.includes('eq("approval_status","approved")'), "Parent API must show newly recorded attendance with its review state");
assert.ok(parentGradeQuery && !parentGradeQuery.includes('eq("manager_released",1)'), "Parent API must show newly recorded grades with their publication state");
assert.ok(parentDisciplineQuery && !parentDisciplineQuery.includes('eq("status","approved")'), "Parent API must show newly recorded discipline and praise with their review state");
assert.ok(parentManagementFunction.includes('eq("status","active")'), "Parent API must return only active assignments");
assert.ok(html.includes("academic-review.html") && html.includes("بررسی اطلاعات آموزشی"), "Manager and deputy portals must route to the academic review page");
assert.ok(publishWorkflow.includes("'academic-review.html'") && publishWorkflow.includes("academic-review.html"), "Academic review page must trigger and enter GitHub Pages deployment");
for (const source of [...academicReviewPage.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map(match => match[1]).filter(Boolean)) {
  assert.doesNotThrow(() => new Function(source), "Academic review page script must have valid JavaScript syntax");
}
console.log("Academic review checks passed: manager/deputy approval, server-side parent publication filters, and deployed review page.");

const managerAssistant = readFileSync("manager-assistant.html", "utf8");
assert.ok(html.includes("دستیار هوشمند مدیر") && html.includes("manager-assistant.html?v=20261116-1"), "Manager portal must expose the authenticated manager assistant entry");
assert.ok(managerAssistant.includes("/functions/v1/school-reports") && managerAssistant.includes("frahoosh_novin_access_token"), "Manager assistant must load data from the authenticated school reports service");
assert.ok(managerAssistant.includes('role!=="manager"') && managerAssistant.includes("frahoosh_novin_school_id"), "Manager assistant must require a manager session and school context");
assert.ok(managerAssistant.includes("data.school?.id") && managerAssistant.includes("schoolId"), "Manager assistant must verify the returned school matches the active session");
assert.ok(managerAssistant.includes("tenant_school_id") === false, "Manager assistant must not query tenant data directly from the browser");
assert.ok(managerAssistant.includes("data.attendance") && managerAssistant.includes("data.executiveRequests") && managerAssistant.includes("data.transportRequests"), "Manager assistant must summarize real attendance and pending operational requests");
assert.ok(managerAssistant.includes("formatToParts") && managerAssistant.includes("todayJalali"), "Manager assistant must compare attendance dates using Persian calendar parts");
assert.ok(managerAssistant.includes('["pending","در انتظار","در انتظار بررسی"'), "Manager assistant must count only explicit pending workflow statuses");
assert.ok(managerAssistant.includes("academic-review.html") && managerAssistant.includes("family-invitations-review.html") && managerAssistant.includes("reports.html"), "Manager assistant must link to existing operational modules");

const loginByUsernameSource = readFileSync("supabase/functions/login-by-username/index.ts", "utf8");
const schoolPortalLoginSource = readFileSync("supabase/functions/school-portal-login/index.ts", "utf8");
assert.ok(loginByUsernameSource.includes('const normalizedPasswordDigits = normalizeDigits(password)') &&
  loginByUsernameSource.includes('const normalizedNumericPassword = /^\\d+$/.test(normalizedPasswordDigits)') &&
  loginByUsernameSource.includes('normalizedNumericPassword !== password'),
  "All roles must accept equivalent Persian/Arabic digits for numeric-only passwords after exact matching fails");
assert.ok(loginByUsernameSource.includes('new Set<string>([original, value])'),
  "Username lookup must match both legacy stored digit forms and normalized input");
assert.ok(schoolPortalLoginSource.includes("profile.tenant_school_id !== school.id") &&
  !schoolPortalLoginSource.includes('?? profiles[0]') &&
  schoolPortalLoginSource.includes('!roleAllowed(profile.role, expectedRole)'),
  "Portal must never fall back to another role profile or let a membership substitute for the selected role profile");
assert.ok(loginByUsernameSource.includes('membership.school_id === selectedSchoolId'),
  "Membership validation must remain tied to the exact selected school");

assert.ok(html.includes('id="exitConfirmLayer"') && html.includes('id="confirmExit"') && html.includes('id="cancelExit"'), "Portal exit must require confirmation in a centered modal dialog");
assert.ok(html.includes("آیا می‌خواهید این صفحه را ترک کنید؟") && html.includes(">بله</button>") && html.includes(">خیر</button>"), "Exit confirmation must use the requested Persian prompt and yes/no labels");
assert.ok(html.includes("document.getElementById('home').onclick=showExitConfirmation"), "The in-panel exit button must open the same confirmation dialog");
assert.ok(html.includes("function showExitConfirmation()") && html.includes("window.addEventListener(\"popstate\",()=>{if(step!==\"panel\")return;showExitConfirmation();armPortalBackGuard();})"), "Android/browser Back must show the confirmation dialog and immediately re-arm the history guard");
assert.ok(html.includes("function armPortalBackGuard()") && html.includes("armPortalBackGuard();"), "Authenticated panel entry must arm the mobile Back guard");
assert.ok(html.includes('document.getElementById("confirmExit").addEventListener("click"') && html.includes('sessionStorage.removeItem(key)') && html.includes('location.replace(new URL("index.html"'), "Session cleanup and navigation must happen only after explicit exit confirmation");
assert.ok(html.includes('schoolCodeInput.readOnly=true') && html.includes("schoolCodeInput.setAttribute('readonly','readonly')"), "Dedicated FRAH001 link must make the school-code field read-only");
assert.ok(landing.includes("school=FRAH001"), "School landing page must preserve the dedicated school code in portal navigation");
assert.ok(html.includes("schoolCodeLock?'FRAH001':normalizeSchoolCode(schoolCodeInput.value)") && html.includes("schoolCodeLock?'FRAH001':document.getElementById('schoolCode').value.trim()"), "Dedicated FRAH001 link must submit the fixed school code for login and recovery even if the input value is modified programmatically");


const portalLoginTimingLogger = schoolPortalLoginSource.match(/const logPerf = \(stage: string, details: Record<string, string \| number \| boolean> = \{\}\) => \{[\s\S]*?\n  \};/)?.[0] ?? "";
assert.ok(portalLoginTimingLogger.includes("performance.now()") &&
  portalLoginTimingLogger.includes("duration_ms") &&
  portalLoginTimingLogger.includes("elapsed_ms") &&
  schoolPortalLoginSource.includes('"school_portal_login_perf"'),
  "The outer school portal login must expose structured stage and total timing diagnostics");
assert.ok(schoolPortalLoginSource.includes('logPerf("username_login_upstream", { upstream_status: loginResponse.status, upstream_ok: loginResponse.ok })') &&
  schoolPortalLoginSource.includes('logPerf("login_success")'),
  "Portal login diagnostics must measure the internal username-login hop and successful end-to-end server path");
assert.ok(!/username|password|access_token|refresh_token|school_id|tenant_school_id/i.test(portalLoginTimingLogger),
  "Portal login timing logs must never include credentials, tokens, or school identifiers");
