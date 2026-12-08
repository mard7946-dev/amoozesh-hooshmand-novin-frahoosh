import fs from "node:fs";
import assert from "node:assert/strict";

const html = fs.readFileSync(new URL("../realtime.html", import.meta.url), "utf8");
const realtimeTokenFunction = fs.readFileSync(new URL("../../supabase/functions/classroom-realtime-token/index.ts", import.meta.url), "utf8");
const classroomAuthorize = fs.readFileSync(new URL("../../supabase/functions/classroom-authorize/index.ts", import.meta.url), "utf8");
const classroomFiles = fs.readFileSync(new URL("../../supabase/functions/classroom-files/index.ts", import.meta.url), "utf8");
const classroomFileStorageMigration = fs.readFileSync(new URL("../../supabase/migrations/20261207170000_classroom_file_sharing.sql", import.meta.url), "utf8");
let inlineScripts = 0;
for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  if (!match[1].trim()) continue;
  new Function(match[1]);
  inlineScripts += 1;
}
assert.ok(inlineScripts > 0, "active classroom page must contain executable JavaScript");
assert.ok(html.includes("https://meet.jit.si/external_api.js"), "Jitsi IFrame API must be loaded");
assert.match(html, /startWithVideoMuted\s*:\s*true/, "student and all other participants must enter Jitsi with camera off by default");
assert.ok(html.includes('const canUseCamera=normalizedRole==="teacher"') && html.includes('$("studentCameraPermission").classList.toggle("hidden",normalizedRole!=="teacher")'), "only the authenticated teacher sees the class-wide camera permission control; student camera starts locked");
assert.ok(html.includes("moderationStatusChanged") && html.includes("participantRoleChanged") && html.includes("getRoomsInfo()") && html.includes('jitsiApi.executeCommand("toggleModeration",true,"video")') && html.includes('jitsiApi.executeCommand("toggleModeration",false,"video")') && html.includes('jitsiApi.executeCommand("muteEveryone","video")') && html.includes("cameraAllowed=!studentVideoModerationEnabled"), "teacher-controlled Jitsi video moderation must detect the local moderator, unlock student cameras only after explicit permission and mute them when permission is revoked");
assert.ok(html.includes('toolbarButtons:["microphone","desktop","fullscreen","fodeviceselection","hangup","profile","chat","raisehand","videoquality","tileview","settings","shortcuts","help"]'), "Jitsi built-in camera control must be hidden so students cannot bypass the role-specific camera button");
assert.ok(html.includes('credentials.room?.cloudflare_meeting_id') && html.includes('شناسهٔ امن اتاق از سرور دریافت نشد'), "Jitsi must use a server-issued opaque room identifier rather than a client-computed public room name");
assert.doesNotMatch(html, /roomScope|const digest=await crypto\.subtle\.digest/, "Jitsi room names must not be derived from predictable school, class and schedule identifiers");
assert.ok(realtimeTokenFunction.includes("cloudflare_meeting_id: roomName") && realtimeTokenFunction.includes("cloudflare_meeting_id: meetingRoomName"), "guest, ad-hoc and scheduled classroom authorization must return the opaque room identifier");
assert.ok(realtimeTokenFunction.includes('crypto.randomUUID().replace(/-/g, "")') && realtimeTokenFunction.includes('meetingRoomName === `frahoosh-${String(profile.tenant_school_id).replace(/-/g, "")}-class-${roomId}`'), "new and predictable legacy scheduled room identifiers must be rotated to random identifiers");
assert.ok(html.includes("فعال‌سازی هفتگی مدیریت برقرار می‌ماند") && html.includes("تا زمان غیرفعال‌سازی مدیر ادامه دارد"), "classroom page must explain persistent weekly activation until manager disables it");
assert.ok(html.includes('id="boardLine"') && html.includes('id="boardRect"') && html.includes('id="boardEllipse"'), "shared whiteboard must expose line, rectangle, and ellipse tools");
assert.ok(html.includes("function makeShapePoints") && html.includes('setBoardMode("ellipse")'), "whiteboard shape tools must serialize as shared paths");
assert.ok(html.includes('id="boardAddPage"') && html.includes('id="boardPrevPage"') && html.includes('id="boardNextPage"'), "teacher must have multi-page whiteboard controls");
assert.ok(html.includes('id="boardImportFile"') && html.includes("async function importBoardPdf") && html.includes("async function importBoardImage"), "teacher must be able to import PDF pages and images onto the shared board");
assert.ok(html.includes("pdfjs-dist@4.10.38") && html.includes("canvasToCompactImage") && html.includes("src.length<=280000"), "PDF and image imports must be rasterized and compressed for the Durable Object state limit");
assert.ok(html.includes('if(item.type==="image")return {...item}') && html.includes('item.type==="image"&&typeof item.src==="string"'), "shared image items must serialize and render for all participants");
assert.ok(html.includes('type:"board.page.add"') && html.includes('type:"board.page.select"') && html.includes("function applyBoardState"), "multi-page state must use the shared Worker protocol");
assert.ok(html.includes('type:"chat.send"') && html.includes('message.type==="chat.message"'), "class chat must send and render shared messages");
assert.ok(html.includes("function bindHostLogin") && html.includes("clearGuestTokenFromUrl()"), "host login from a guest invite must bind the login handler and clear the guest token before redirect");
assert.ok(html.includes('if(accessToken){history.replaceState(null,"",clearGuestTokenFromUrl());location.reload();return;}'), "an already-authenticated host opening a guest invite must continue without re-entering credentials");
assert.ok(html.includes("frahoosh-board-lab.mhmardaneh43.workers.dev"), "shared-board Worker endpoint must be configured");
assert.ok(html.includes("./collaboration-worker/src/client.mjs"), "shared-board client module must be loaded");
assert.ok(html.includes('normalizedRole==="student"?String(profile?.display_name||"").trim()') && !html.includes('normalizedRole==="student"?"دانش‌آموز-"'), "student display names must use the server-returned official roster name");
assert.ok(classroomAuthorize.includes("studentDisplayName = rosterName") && classroomAuthorize.includes("profile.national_code") && classroomAuthorize.includes("student.class_name"), "student identity and class membership must resolve from the authenticated national-code roster record");
assert.ok(classroomAuthorize.includes("اطلاعات ثبت‌شده در فهرست کلاس همخوانی ندارد"), "missing or incomplete roster identity must be denied with a clear mismatch message");
assert.ok(html.includes('id="classFilesPanel"') && html.includes('id="classFileUploadForm"') && html.includes('id="classFilesList"'), "class members must have a file upload and shared file list");
assert.ok(html.includes('/functions/v1/classroom-files') && html.includes('classFilesRequest("upload",file)') && html.includes('classFilesRequest("list")'), "file upload and listing must use the authenticated server endpoint");
assert.ok(classroomFiles.includes("classroom-authorize") && classroomFiles.includes("tenant_school_id") && classroomFiles.includes("schedule_entry_id"), "file access must re-check school, room and exact weekly schedule authorization on the server");
assert.ok(classroomFiles.includes('const isManager = ["manager", "مدیر", "مدیریت"].includes(role)') && html.includes('normalizedRole==="manager"'), "school managers must have scoped access to classroom files while testing");
assert.ok(classroomFiles.includes("createSignedUrl") && classroomFiles.includes("classroom-board-files") && classroomFiles.includes("15 * 1024 * 1024"), "class files must stay private, use expiring download URLs and enforce a size limit");
assert.ok(classroomFileStorageMigration.includes("15728640") && !classroomFileStorageMigration.includes("31457280"), "Storage bucket limit must match the 15 MiB enforced by the upload endpoint and UI");
assert.ok(html.includes("#meetingMount{position:relative!important") && html.includes("height:220px!important") && html.includes("pointer-events:auto!important") && html.includes("prejoinConfig:{enabled:true}") && html.includes("id=\"jitsiConnectPanel\""), "Jitsi must show a compact, interactive prejoin panel so participants explicitly connect before using Frahoosh microphone controls");
assert.ok(html.includes("const schedule=Array.isArray(data.schedule)?data.schedule:[]"), "active classroom page must list weekly timetable entries");
assert.ok(html.includes("room.weekday") && html.includes("room.period_label"), "weekly timetable day and period must be visible");
assert.ok(html.includes("enterRoom(room,item.scheduleEntryId)"), "selected timetable entry id must be passed into classroom entry");
assert.ok(classroomAuthorize.includes("scheduledToday") && classroomAuthorize.includes("isClassroomBellActive(period, clock)"), "server must enforce the scheduled weekday and fixed bell window");
assert.ok(classroomAuthorize.includes("const schoolManager =") && classroomAuthorize.includes("(schoolManager || (enabledForDate && !explicitlyDisabled && scheduledToday && bellActive))") && cSafeManagerEntry(classroomAuthorize), "school managers may enter their own school rooms without timetable activation or bell-time restrictions");
assert.ok(html.includes('?"manager":""') && html.includes('if(normalizedRole!=="manager")startBellTimer'), "manager classroom test sessions must not be treated as teacher/student bell-limited sessions");
assert.ok(classroomAuthorize.includes("Number(entry.schedule_entry_id) === requestedEntryId"), "server must bind the requested room to the exact weekly schedule entry");
assert.ok(!/livekit-client|LivekitClient|liveRoom/i.test(html), "active classroom page must not load or call LiveKit");
assert.ok(!/createLiveKitParticipantToken|livekit/i.test(realtimeTokenFunction), "Jitsi authorization function must not depend on LiveKit");
function cSafeManagerEntry(source){return source.includes("!matchingEntry.is_active && !schoolManager");}
console.log("Validated " + inlineScripts + " inline script(s) in active classroom page.");

assert.ok(html.includes('id="participantsPanel"') && html.includes('id="participantsList"') && html.includes('فعال') && html.includes('غیرفعال'), "all class participants must appear in one roster with active/inactive status");
assert.ok(html.includes("function renderBoardParticipants") && html.includes("classRoster") && html.includes('message.type==="participant.left"'), "roster status must update from live collaboration presence while retaining inactive class members");
assert.ok(html.includes("#meetingMount{position:relative!important") && html.includes("opacity:1!important") && html.includes("pointer-events:auto!important") && html.includes("height:220px!important"), "Jitsi iframe must remain visible and interactive in a compact panel so users can press its join control");
assert.ok(html.includes("prejoinConfig:{enabled:true}") && html.includes("اتصال برقرار شد. حالا در صورت نیاز میکروفن خود را"), "participants must explicitly join through the compact Jitsi panel before Frahoosh prompts them to enable the microphone");
assert.ok(html.indexOf('$("meetingPanel").classList.remove("hidden");$("selector").classList.add("hidden");') < html.indexOf('new JitsiMeetExternalAPI("meet.jit.si"'), "Jitsi iframe must be created only after its compact parent panel is visible so the iframe receives usable dimensions");
assert.ok(html.includes('normalizedRole==="student"&&!adHoc') && html.includes("new BoardCollaborationClient") && html.includes("boardCollab.connect"), "authenticated students must join the same read-only collaborative whiteboard as the teacher");
assert.ok(classroomAuthorize.includes("class_participants: classParticipants") && classroomAuthorize.includes('admin.from("students").select("*")'), "server must return the official roster for the exact scheduled class");
assert.ok(realtimeTokenFunction.includes("authorization.profile?.display_name") && !realtimeTokenFunction.includes("دانش‌آموز-${authData.user.id.slice(-4)}"), "Jitsi display name must use the server-resolved official student name");
assert.ok(html.includes('id="classFileUploadForm"') && html.includes('id="classFileSend"'), "classroom must provide a dedicated shared-file upload panel");

assert.ok(html.includes('type:"permission.set"') && html.includes('["teacher","manager"].includes(boardRole)&&person.role==="student"'), "managers and teachers must retain the ability to grant or revoke whiteboard writing permission without adding extra participant cards");

assert.ok(html.includes('id="bellCountdown"') && html.includes("function startBellTimer") && html.includes("function stopBellTimer"), "scheduled classroom must show and clean up its fixed-bell countdown");
assert.ok(html.includes('postFunction("classroom-authorize",{room_id:bellRoomId,schedule_entry_id:bellScheduleEntryId,active_role:bellRole})') && html.includes("۵ دقیقه تا پایان زنگ باقی مانده است"), "classroom timer must revalidate the bell with the server and warn five minutes before end");
assert.ok(classroomAuthorize.includes("isClassroomBellActive(period, clock)") && classroomAuthorize.includes("bell_end_at: tehranDateTimeToIso"), "server authorization must enforce fixed bell windows and return Tehran bell deadline");

assert.ok(html.includes('function beginAttendance') && html.includes('function closeAttendance') && html.includes('/functions/v1/classroom-attendance'), "scheduled teacher and student sessions must open, heartbeat and close server attendance records");
assert.ok(html.includes('audioLevelsChanged') && html.includes('activityAudioSeconds') && html.includes('instrumentBoardActivity'), "teacher activity metrics must use local audio-level signals and actual board actions");
assert.ok(html.includes('activityFileUploads') && html.includes('activityFileDownloads'), "teacher file usage events must be counted separately from file-reading duration");

assert.ok(html.includes("activityAudioSeconds+=1") && !html.includes("activityAudioSeconds+=20"), "audio speaking duration must be accumulated once per second without heartbeat double counting");
assert.ok(html.includes("activityFileDownloads+=1") && !html.includes("activityFileOpens+=1;activityFileDownloads+=1"), "file downloads must not be double-counted as both open and download");

assert.match(html, /#roomList\s+\.room\{[^}]*background:#1a2940;[^}]*color:#fff/, "authorized classroom cards must use dark surfaces and white readable text");
assert.match(html, /#roomList \.room:disabled\{[^}]*background:#26384d;[^}]*color:#fff;[^}]*opacity:1/, "disabled classroom cards must retain full-opacity white text on a dark surface");
assert.match(html, /\.whiteboard-tools button,\.whiteboard-pages button\{[^}]*background:#1a2940;[^}]*color:#fff/, "whiteboard controls must use dark buttons with white labels");
assert.match(html, /\.whiteboard-tools button\.active\{[^}]*background:#075e63;[^}]*color:#fff/, "active whiteboard tool must remain distinguishable with white readable text");
