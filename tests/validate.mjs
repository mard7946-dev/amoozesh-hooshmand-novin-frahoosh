import { readFileSync } from "node:fs";
import assert from "node:assert/strict";

const landing = readFileSync(new URL("../index.html", import.meta.url), "utf8");
const classroom = readFileSync(new URL("../classroom.html", import.meta.url), "utf8");
const classroomSchedule = readFileSync(new URL("../classroom/schedule.html", import.meta.url), "utf8");
const classroomManagement = readFileSync(new URL("../classroom/management.html", import.meta.url), "utf8");
const apiSource = readFileSync(new URL("../supabase/functions/classroom-management/index.ts", import.meta.url), "utf8");
const classroomAuthorize = readFileSync(new URL("../supabase/functions/classroom-authorize/index.ts", import.meta.url), "utf8");
const publishWorkflow = readFileSync(new URL("../.github/workflows/publish-six-icon-portal.yml", import.meta.url), "utf8");
const portal = readFileSync(new URL("../server/public/portal.html", import.meta.url), "utf8");
const rootPortal = readFileSync(new URL("../portal.html", import.meta.url), "utf8");
const server = readFileSync(new URL("../server/src/server.js", import.meta.url), "utf8");
const parentMeetings = readFileSync(new URL("../parent-meetings.html", import.meta.url), "utf8");
const parentMeetingsApi = readFileSync(new URL("../supabase/functions/parent-meetings/index.ts", import.meta.url), "utf8");
const parentMeetingMembershipMigration = readFileSync(new URL("../supabase/migrations/20261031150000_backfill_school_memberships_for_existing_accounts.sql", import.meta.url), "utf8");
const usersPage = readFileSync(new URL("../users.html", import.meta.url), "utf8");
const adminUsersApi = readFileSync(new URL("../supabase/functions/admin-manage-users/index.ts", import.meta.url), "utf8");
const adHocMeetingsPage = readFileSync(new URL("../classroom/meetings.html", import.meta.url), "utf8");
const adHocMeetingsApi = readFileSync(new URL("../supabase/functions/classroom-meetings/index.ts", import.meta.url), "utf8");
const adHocMeetingTokenApi = readFileSync(new URL("../supabase/functions/classroom-realtime-token/index.ts", import.meta.url), "utf8");
const adHocMeetingMigration = readFileSync(new URL("../supabase/migrations/20261109000000_classroom_ad_hoc_meetings.sql", import.meta.url), "utf8");
const realtimeMeetingPage = readFileSync(new URL("../classroom/realtime.html", import.meta.url), "utf8");
const serviceWorker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");
const loginByUsername = readFileSync(new URL("../supabase/functions/login-by-username/index.ts", import.meta.url), "utf8");

const portalSource = readFileSync(new URL("../portal.html", import.meta.url), "utf8");
assert.ok(portalSource.includes("['manager','teacher','student'].includes(classroomRole)?'classroom/schedule.html':'classroom/'"), "Manager, teacher, and student classroom entry must use the LiveKit-backed schedule route");
assert.ok(classroomManagement.includes("new URL('realtime.html',location.href)") && !classroomManagement.includes("new URL('index.html',location.href)"), "Teacher room entry from classroom management must open the LiveKit classroom, not the legacy P2P page");
assert.ok(realtimeMeetingPage.includes("livekit-client@2.15.6"), "LiveKit client must remain pinned to the verified SDK version");
assert.ok(realtimeMeetingPage.includes("livekit-client@2.15.6") && realtimeMeetingPage.includes("livekitRoom.connect(credentials.server_url,credentials.token"), "Active classroom must connect to LiveKit using server-issued credentials");
assert.ok(realtimeMeetingPage.includes('mediaParticipants.find(participant=>participant.id==="user-"+String(person.user_id))'), "Microphone moderation must target the authenticated LiveKit participant identity, independently of whiteboard presence");
assert.ok(realtimeMeetingPage.includes('livekitRoom.remoteParticipants.has("user-"+userId)'), "Microphone permission must reject stale or disconnected roster entries");
assert.ok(realtimeMeetingPage.includes("await livekitRoom.localParticipant.publishData(payload,{reliable:true,destinationIdentities:[identity]})"), "Microphone permission updates must be delivered reliably to the selected student only");
assert.ok(!/JitsiMeetExternalAPI|meet\\.jit\\.si|jitsiApi/i.test(realtimeMeetingPage), "Active classroom client must not depend on Jitsi");
assert.ok(adHocMeetingTokenApi.includes("createLiveKitParticipantToken") && adHocMeetingTokenApi.includes("...livekit"), "Classroom authorization must issue LiveKit participant credentials");
const classroomHome = readFileSync(new URL("../classroom/index.html", import.meta.url), "utf8");

assert.ok(["manager","deputy","teacher","parent","student","counselor"].every(role => landing.includes(`href="portal.html?step=login&role=${role}&school=FRAH001"`)), "School landing must route all six roles through the authenticated portal with the fixed FRAH001 school context");
assert.ok(!landing.includes('href="./classroom.html?role=teacher"') && !landing.includes('href="./classroom.html?role=student"'), "Landing must not expose direct unauthenticated classroom entry");
assert.ok(!landing.includes("supabase"), "Landing must not depend on Supabase");
assert.ok(!/service[_-]?role|sb_secret_/i.test(classroom), "Classroom must not expose privileged Supabase credentials");
for (const id of ["board", "mic", "camera", "share", "hand", "leave", "leaveTop", "chatForm", "chatInput", "people", "participantCount", "roomName", "roomInfo"]) {
  assert.ok(classroom.includes('id="' + id + '"'), "Missing current classroom control: " + id);
}
assert.ok(classroom.includes("async function authorize(roomId)"), "Classroom must verify entry with the authorization function");
assert.ok(classroom.includes("classroom-authorize"), "Classroom must call the server-side classroom authorization endpoint");
assert.ok(classroom.includes("if(!token)"), "Classroom must reject entry without an authenticated session");
assert.ok(classroom.includes("if(!response.ok||!data.ok)"), "Classroom must reject unsuccessful authorization responses");
assert.ok(classroom.includes("navigator.mediaDevices.getUserMedia"), "Classroom must request explicit local microphone/camera permission");
assert.ok(classroom.includes("صدا، تصویر زنده و گفت‌وگوی چندکاربره هنوز"), "Classroom must not claim live media is connected when it is not");
assert.ok(portal.includes("import/excel"), "Portal should support Excel import");
assert.ok(portal.includes("/schedule/today"), "Portal should show daily schedule");
assert.ok(server.includes("api/auth/student-login"), "Backend should support student identity login");
assert.ok(usersPage.includes('id="parentExcel"') && usersPage.includes('id="parentTemplate"') && usersPage.includes('id="importParents"'), "Users page must provide parent Excel upload and downloadable template");
assert.ok(usersPage.includes('action:"import_parents"'), "Parent Excel upload must call the protected bulk-import action");
assert.ok(usersPage.includes("کد ملی ولی") && usersPage.includes("کد ملی دانش‌آموز"), "Parent template must identify guardian and child by national code");
assert.ok(usersPage.includes("نام کاربری ولی") && usersPage.includes("رمز اولیه"), "Import results must show credentials for newly created parent accounts");
assert.ok(adminUsersApi.includes('action === "import_parents"'), "Admin API must implement the bulk parent import action");
assert.ok(adminUsersApi.includes('parent_children').toString() && adminUsersApi.includes('onConflict: "parent_username,student_id"'), "Bulk import must create idempotent parent-child links");
assert.ok(adminUsersApi.includes('school_memberships') && adminUsersApi.includes('role: "parent"'), "Bulk import must activate parent school membership");
assert.ok(adminUsersApi.includes('admin.auth.admin.createUser'), "Bulk import must create real Supabase Auth accounts");
assert.ok(adminUsersApi.includes('tenant_school_id: schoolId'), "Bulk import must scope accounts and links to the manager school");
assert.ok(parentMeetings.includes("ثبت و ارسال برای معاون"), "Parent meeting form must let parents submit a request for deputy review");
assert.ok(rootPortal.includes("parent-meetings.html?v=20261031-meetings-2"), "Parent meeting navigation must bypass stale cached meeting pages");
assert.ok(rootPortal.includes("تأیید ملاقات اولیا") && rootPortal.includes("درخواست‌های ملاقات") && rootPortal.includes("parent-meetings.html?v=20261031-meetings-3"), "Manager and teacher must have navigation to their meeting approval/response queues");
assert.ok(parentMeetings.includes("role==='teacher'&&m.recipient_user_id&&m.status==='awaiting_recipient'"), "Only the selected teacher should see the final response controls");
assert.ok(parentMeetings.includes("علت رد درخواست را وارد کنید (الزامی)"), "Teacher rejection must require a reason in the UI");
assert.ok(parentMeetingsApi.includes('patch.status="pending_manager"') && parentMeetingsApi.includes('patch.manager_approval="pending"'), "Deputy approval must route the request to the manager before the teacher");
assert.ok(parentMeetingsApi.includes('response==="rejected"&&!responseNote'), "The API must reject a teacher rejection without a reason");
assert.ok(parentMeetingsApi.includes('clean(recipient.role).toLowerCase()!=="teacher"'), "Meeting requests must target a teacher account only");
assert.ok(parentMeetingMembershipMigration.toLowerCase().includes("on conflict (school_id, auth_user_id, role) do nothing"), "Membership backfill must preserve existing membership states");
assert.ok(server.includes("app.get('/api/auth/me', auth"), "Backend should provide authenticated session identity");
assert.ok(server.includes("app.get('/api/classes/:id/access', auth"), "Backend should validate access to a specific classroom");
assert.ok(classroom.includes("authorize(roomId)") && classroom.includes("classroom-authorize"), "Classroom must validate session and room access before entering");
assert.ok(server.includes("app.get('/api/rtc-config', auth"), "RTC config must require an authenticated session");
assert.ok(server.includes("RTC_ICE_SERVERS_JSON"), "Server must accept ICE/TURN configuration from environment, not source code");
assert.ok(classroom.includes("صدا، تصویر زنده و گفت‌وگوی چندکاربره هنوز"), "Classroom must clearly disclose that real-time media is not yet connected");
assert.ok(server.includes("NATIONAL_ID_HMAC_SECRET"), "Backend should hash national IDs with a server secret");
assert.ok(server.includes("allow('manager','educational_deputy','teacher','pastoral_deputy')"), "Management and teaching staff should be authorized to start classes");
assert.ok(server.includes("if (['teacher','pastoral_deputy'].includes(req.user.role))"), "Teaching staff should remain restricted to their scheduled lesson period");
assert.ok(server.includes("app.post('/api/staff', auth, allow('manager')"), "Only managers may create staff accounts");
assert.ok(server.includes("app.post('/api/classes', auth, allow('manager')"), "Only managers may create classrooms");
assert.ok(portal.includes("const canManageClasses=user.role==='manager'"), "Only managers should see classroom creation controls");
assert.ok(portal.includes("chosen==='manager'&&user.role!=='manager'"), "Deputies, teachers, and students must not impersonate manager role in portal");
assert.ok(server.includes("app.post('/api/account/credentials', auth, allow('manager')"), "Only the manager may change manager credentials");
assert.ok(portal.includes("credentialsForm") && portal.includes("api('/account/credentials'"), "Portal should allow manager credential rotation");
assert.ok(portal.includes("password:$('password').value"), "Login must preserve mixed-character passwords");
assert.ok(!portal.includes('id="password" type="password" inputmode="numeric"'), "Password input must not force a numeric mobile keyboard");
assert.ok(server.includes("DELETE FROM classroom_sessions WHERE token_hash=$1"), "Logout must revoke the server-side session");
assert.ok(server.includes("educational_deputy") && server.includes("executive_deputy") && server.includes("pastoral_deputy"), "Backend should support school deputy roles");
assert.ok(server.includes("password.length < 8") && server.includes("hashPassword(password)"), "Staff passwords must be validated and securely hashed");
assert.ok(portal.includes("staffForm") && portal.includes("api('/staff'"), "Manager portal should create staff accounts");
assert.ok(portal.includes("managerOnlyTools") && portal.includes("staffTools"), "Staff administration tools should be manager-only");
for (const [name, html] of [["index.html", landing], ["classroom.html", classroom], ["classroom/schedule.html", classroomSchedule], ["classroom/management.html", classroomManagement], ["classroom/meetings.html", adHocMeetingsPage], ["classroom/realtime.html", realtimeMeetingPage], ["classroom/index.html", classroomHome], ["portal.html", portal], ["root portal.html", rootPortal], ["users.html", usersPage]]) {
  const scripts = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi)].filter(m => !/\btype\s*=\s*["']module["']/i.test(m[1] || "")).map(m => m[2]).filter(s => s.trim());
  for (const source of scripts) assert.doesNotThrow(() => new Function(source), name + " has invalid JS syntax");
}

assert.ok(rootPortal.includes("const entry=['manager','teacher','student'].includes(classroomRole)?'classroom/schedule.html':'classroom/'") && rootPortal.includes("location.href=entry+'?role='"), "Managers, teachers, and students must land on their authorized daily/weekly schedule before entering a classroom");
assert.ok(classroomSchedule.includes("Asia/Tehran"), "Weekly schedule must use Iran local time");
assert.ok(classroomSchedule.includes("data.schedule"), "Weekly schedule must render server-authorized schedule entries");
assert.ok(classroomSchedule.includes("!lesson.id"), "Unlinked schedule slots must not expose a room-entry action");
assert.ok(classroomSchedule.includes("schedule_entry_id"), "Room entry must be tied to the exact schedule slot");
assert.ok(publishWorkflow.includes("cp classroom/schedule.html _site/classroom/schedule.html"), "Pages workflow must publish the weekly schedule page");


assert.ok(classroomManagement.includes("try{await loadTeacherSchedule()}catch(e){") && classroomManagement.includes("await bindTeacherRosterSelectors()}"), "A disabled or unavailable online-class schedule must not block teacher attendance, grades, homework, and discipline tools");
assert.ok(classroomManagement.includes('value="import_weekly_schedule"'), "Management must offer a separate full weekly schedule import");
assert.ok(classroomManagement.includes("normalizeExcelClock"), "Weekly schedule import must normalize Excel time cells");
assert.ok(classroomManagement.includes("import_timetable"), "Existing teacher-to-class Excel import must remain available");
assert.ok(apiSource.includes('action === "import_weekly_schedule"'), "Backend must persist weekly schedule entries separately");
assert.ok(apiSource.includes('action === "list_weekly_schedule"'), "Manager must be able to list all schedule entries for approval");
assert.ok(apiSource.includes('action === "set_weekly_schedule_enabled"'), "Manager must control individual, class-wide, and school-wide schedule activation");
assert.ok(apiSource.includes('day_enabled: existing?.day_enabled === true'), "New schedule rows must remain disabled until the manager activates them");
assert.ok(classroomManagement.includes('id="activation"') && classroomManagement.includes('id="activateToday"') && classroomManagement.includes('فعال‌سازی هفتگی همه کلاس‌ها'), "Manager UI must provide separate daily and weekly schedule activation controls");
assert.ok(classroomManagement.includes('data-entry-toggle') && classroomManagement.includes('data-class-enable'), "Manager UI must allow per-slot and per-class activation");
assert.ok(apiSource.includes('from("weekly_schedule_entries")'), "Weekly schedule importer must write the weekly schedule table");


assert.ok(classroomAuthorize.includes("isScheduleEntryEnabledForDate") && classroomAuthorize.includes("activated_today: activatedToday") && classroomAuthorize.includes("manualDailyClassroomMode"), "non-target schools retain weekly schedule behavior while Frahoosh requires a same-day manager override");
assert.ok(classroomAuthorize.includes("isClassroomBellActive(period, clock)") && classroomAuthorize.includes("bell_end_at: manualDailyClassroomMode") && classroomAuthorize.includes("getDailyActivationEndAt"), "Non-target scheduled rooms retain fixed Tehran bell windows while Frahoosh returns the manual 50-minute deadline");
assert.ok(classroomAuthorize.includes("Number(entry.schedule_entry_id) === requestedEntryId") && classroomAuthorize.includes("Number(entry.id) === requestedId"), "Room access must remain restricted to the exact schedule entry even when bell-time gating is disabled for Frahoosh");
assert.ok(classroomAuthorize.includes('schedule_entry_id'), "Room entry must be tied to an exact weekly schedule row");


const verificationFunction = readFileSync(new URL("../supabase/functions/classroom-verification/index.ts", import.meta.url), "utf8");
const verificationMigration = readFileSync(new URL("../supabase/migrations/20261108220000_classroom_verification_by_period.sql", import.meta.url), "utf8");
const verificationUi = readFileSync(new URL("../classroom/management.html", import.meta.url), "utf8");
assert.ok(verificationFunction.includes('classroom_verification_period_settings') && verificationFunction.includes('eq("period",Number(entry.period))'), "Student checks must read one school-scoped setting shared by the assigned bell");
assert.ok(verificationFunction.includes('sessionCheckpointMinutes'), "Both checks must scale to the exact session window, including parallel half-bell sessions");
assert.ok(verificationFunction.includes('eq("period",period)') && verificationFunction.includes('onConflict:"tenant_school_id,period"'), "Manager saves must target a single setting per school and bell");
assert.ok(verificationUi.includes("ذخیره برای همه کلاس‌ها") && verificationUi.includes("data-verification-period"), "Manager UI must save one row per bell rather than one row per weekly session");
assert.ok(verificationMigration.includes("primary key (tenant_school_id, period)") && verificationMigration.includes("check1_position") && verificationMigration.includes("check2_position"), "Migration must persist two shared positions per school bell");

assert.ok(adHocMeetingsApi.includes('action === "create"') && adHocMeetingsApi.includes('action === "list"') && adHocMeetingsApi.includes('action === "end"'), "Manager API must create, list, and end ad-hoc meetings");
assert.ok(adHocMeetingsApi.includes("isManager(profile.role)") && adHocMeetingsApi.includes("const meetingRoomName ="), "Only managers may create school-scoped provider room records");
assert.ok(adHocMeetingsApi.includes("cloudflare_meeting_id: meetingRoomName"), "Ad-hoc meeting records must retain the compatibility room key used by the LiveKit token endpoint");
assert.ok(adHocMeetingMigration.includes("classroom_ad_hoc_meetings") && adHocMeetingMigration.includes("enable row level security") && adHocMeetingMigration.includes("revoke all"), "Ad-hoc meeting records must be protected behind server authorization");
assert.ok(adHocMeetingTokenApi.includes('eq("join_code", joinCode)') && adHocMeetingTokenApi.includes("audience_roles") && adHocMeetingTokenApi.includes("expires_at"), "Ad-hoc meeting token issuance must validate link, audience, school, and expiry");
assert.ok(realtimeMeetingPage.includes('query.get("meeting_id")') && realtimeMeetingPage.includes('query.get("join_code")') && realtimeMeetingPage.includes('meeting_id:adHoc.id'), "Realtime room must accept manager-issued meeting links");
assert.ok(adHocMeetingsPage.includes("ساخت جلسه و دریافت لینک") && adHocMeetingsPage.includes("کپی لینک دعوت") && adHocMeetingsPage.includes("تمام حساب‌های فعال مدرسه"), "Manager page must create and share meeting links with audience controls");
assert.ok(adHocMeetingsPage.includes("ورود میزبان / عضو مدرسه") && adHocMeetingsPage.includes("roleNames"), "Manager must be able to enter an active meeting through the school host link and see Persian audience labels");
assert.ok(classroomHome.includes('id="managerMeetingsLink"') && classroomHome.includes("meetings.html"), "Online classroom home must expose ad-hoc meeting creation to managers");

const manualDailyCronMigration = readFileSync(new URL("../supabase/migrations/20261211070000_preserve_manual_daily_classroom_activation.sql", import.meta.url), "utf8");
assert.ok(manualDailyCronMigration.includes("CREATE OR REPLACE FUNCTION public.refresh_online_class_statuses()"), "Manual daily activation migration must replace the legacy minute scheduler");
assert.ok(manualDailyCronMigration.includes("school_code = 'FRAH001'"), "The manual activation exception must be scoped by the exact school code");
assert.ok((manualDailyCronMigration.match(/v_manual_school_id IS NULL OR [wc]\.tenant_school_id IS DISTINCT FROM v_manual_school_id/g) || []).length >= 3, "Legacy weekly schedule and room updates must exclude the manual-activation school");
assert.ok(manualDailyCronMigration.includes("w.tenant_school_id = v_manual_school_id"), "Automatic room closing must also exclude rooms attached to the manual-activation school");

assert.ok(loginByUsername.includes("normalizedPasswordDigits") && loginByUsername.includes("normalizedNumericPassword") && loginByUsername.includes("if ((error || !data.session || !data.user) &&") && loginByUsername.includes("password: normalizedNumericPassword"), "All roles must accept equivalent Persian/Arabic numeric-only passwords only after the exact password attempt fails");
assert.ok(rootPortal.includes('id="togglePassword"') && rootPortal.includes("passwordInput.type=reveal?'text':'password'"), "Portal login must let users reveal and verify the password they entered");
assert.ok(serviceWorker.includes("const VERSION = 'frahoosh-pwa-v7'") && serviceWorker.includes("STATIC_DESTINATIONS"), "Static asset caching must use the bumped cache version and explicit request destinations");
assert.ok(serviceWorker.includes("request.mode === 'navigate' && url.pathname === BASE + 'exam-planner.html'") && serviceWorker.includes("fetch(request, { cache: 'no-store' })"), "Exam planner navigation must bypass stale service-worker navigation cache");
assert.ok(serviceWorker.includes("request.method !== 'GET'") && serviceWorker.includes("url.origin !== self.location.origin"), "Service worker must not cache non-GET or cross-origin requests");
assert.ok(serviceWorker.includes("isPublicStaticAsset(request, url)") && serviceWorker.includes("STATIC_FILE.test(url.pathname)"), "Only same-origin static file requests may use the runtime asset cache");
assert.ok(serviceWorker.includes("request.headers.has('authorization')") && /no-store|private/.test(serviceWorker), "Authenticated and private/no-store responses must never be added to the static cache");
assert.ok(serviceWorker.includes("MAX_STATIC_ENTRIES") && serviceWorker.includes("cache.keys()"), "Runtime static asset cache must have a bounded entry count");
assert.ok(serviceWorker.includes("if (request.mode === 'navigate')") && serviceWorker.includes("catch (_)"), "Navigation remains network-first and cache failures must not break successful asset requests");


const examPlannerPoster = readFileSync(new URL("../exam-planner.html", import.meta.url), "utf8");
assert.ok(examPlannerPoster.includes("مدرسه مشارکتی سردارشهید حاجی زاده ۲"), "Public exam poster must display the exact school name including school number 2");
assert.ok(examPlannerPoster.includes('dateFa(item.exam_date),dateCenter,rowY+rowH*.38') && examPlannerPoster.includes('day,dateCenter,rowY+rowH*.76'), "Public exam poster must stack each date and weekday on separate aligned lines");
assert.ok(examPlannerPoster.includes('for(const x of [subjectDivider,dateDivider])') && examPlannerPoster.includes('ctx.strokeStyle="#6f3828"'), "Public exam poster must draw clear vertical table column dividers");

console.log("Static checks passed: classroom controls, portal workflows, bulk parent Excel import, school-scoped links, and page script syntax.");


const schoolPortalLogin = readFileSync(new URL("../supabase/functions/school-portal-login/index.ts", import.meta.url), "utf8");
assert.ok(schoolPortalLogin.includes("require_active_subscription: true"), "Portal login must request subscription validation from the shared authentication function");
assert.ok(schoolPortalLogin.includes("login.subscription_active !== true"), "Portal login must reject missing or inactive subscription context");
assert.ok(!schoolPortalLogin.includes("admin.auth.admin.getUserById"), "Portal login must reuse Auth user metadata returned by the successful sign-in");
assert.ok(!schoolPortalLogin.includes('from("school_memberships")') && !schoolPortalLogin.includes('from("school_subscriptions")'), "Portal login must not repeat school membership or subscription queries already completed by authentication");
assert.ok(loginByUsername.includes("accountCandidates.find") && !loginByUsername.includes("accountRowsQuery"), "Username login must reuse the scoped account row rather than querying it again after Auth");
const loginRpcMigration = readFileSync(new URL("../supabase/migrations/20261212100000_aggregate_school_portal_login_lookups.sql", import.meta.url), "utf8");
assert.ok((loginByUsername.split('"resolve_school_portal_login"').length - 1) === 2, "School login must use exactly two aggregated RPC calls, before and after Supabase Auth");
assert.ok(loginByUsername.includes("p_auth_user_id: null") && loginByUsername.includes("p_auth_user_id: data.user.id") &&
  loginByUsername.includes("accessContext?.account_authorized !== true") &&
  loginByUsername.includes("memberships.some((membership) =>") &&
  loginRpcMigration.includes("m.is_active = true"),
  "Post-authentication RPC must preserve account ownership and require an active membership in the selected school");
assert.ok(loginByUsername.includes("accessContext.student_match_count") && loginByUsername.includes("accessContext.student_class_name") &&
  loginRpcMigration.includes("st.tenant_school_id = p_school_id") &&
  loginRpcMigration.includes("student_match_count"),
  "Student roster validation must remain school-scoped and return only the matched class name, not the national code");
assert.ok(loginByUsername.includes("accessContext.subscription_active === true") &&
  loginRpcMigration.includes("ss.status in ('active', 'past_due')"),
  "Subscription validation must remain in the aggregated RPC and reject inactive subscriptions");
