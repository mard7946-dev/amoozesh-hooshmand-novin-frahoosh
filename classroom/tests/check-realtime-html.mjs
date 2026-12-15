import fs from "node:fs";
import assert from "node:assert/strict";

const html = fs.readFileSync(new URL("../realtime.html", import.meta.url), "utf8");
const boardClient = fs.readFileSync(new URL("../collaboration-worker/src/client.mjs", import.meta.url), "utf8");
const realtimeTokenFunction = fs.readFileSync(new URL("../../supabase/functions/classroom-realtime-token/index.ts", import.meta.url), "utf8");
const livekitHelper = fs.readFileSync(new URL("../../supabase/functions/_shared/livekit.ts", import.meta.url), "utf8");
const classroomMediaControl = fs.readFileSync(new URL("../../supabase/functions/classroom-media-control/index.ts", import.meta.url), "utf8");
const boardWorker = fs.readFileSync(new URL("../../docs/prototypes/realtime-sfu/board/src/index.mjs", import.meta.url), "utf8");
const classroomAuthorize = fs.readFileSync(new URL("../../supabase/functions/classroom-authorize/index.ts", import.meta.url), "utf8");
const classroomManagement = fs.readFileSync(new URL("../../supabase/functions/classroom-management/index.ts", import.meta.url), "utf8");
const classroomManagementPage = fs.readFileSync(new URL("../management.html", import.meta.url), "utf8");
const classroomAttendance = fs.readFileSync(new URL("../../supabase/functions/classroom-attendance/index.ts", import.meta.url), "utf8");
const classroomFiles = fs.readFileSync(new URL("../../supabase/functions/classroom-files/index.ts", import.meta.url), "utf8");
const classroomFileStorage = fs.readFileSync(new URL("../../supabase/functions/_shared/classroom-file-storage.mjs", import.meta.url), "utf8");
const classroomFileScope = fs.readFileSync(new URL("../../supabase/functions/_shared/classroom-file-scope.mjs", import.meta.url), "utf8");
const classroomFileStorageMigration = fs.readFileSync(new URL("../../supabase/migrations/20261207170000_classroom_file_sharing.sql", import.meta.url), "utf8");
let inlineScripts = 0;
for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  if (!match[1].trim()) continue;
  new Function(match[1]);
  inlineScripts += 1;
}
assert.ok(inlineScripts > 0, "active classroom page must contain executable JavaScript");
assert.ok(html.includes('const canUseCamera=normalizedRole==="teacher"||Boolean(credentials.can_share_screen)') && html.includes('$("studentCameraPermission").classList.toggle("hidden",!["teacher","manager"].includes(normalizedRole))'), "only the authenticated teacher or same-school manager sees the class-wide camera permission control; student camera starts locked");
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
assert.ok(html.includes('message.type==="chat.snapshot"') && html.includes("renderChatHistory(message.messages)"), "class chat must restore recent messages after joining or reconnecting");
assert.ok(html.includes('$("boardMoreTools").open=true') && html.includes('$("boardTextValue").focus()'), "selecting the text tool must open and focus its text input");
assert.ok(html.includes("unpkg.com/pdfjs-dist@4.10.38") && html.includes("sharePdfInClassFiles") && html.includes("pdf.numPages>15"), "PDF import must retry an alternate CDN and share full books that exceed the board page limit");
assert.ok(html.includes("تغییر تخته با موفقیت برای شرکت‌کنندگان همگام شد.") && html.includes("ارسال تغییر تخته انجام نشد"), "board actions must expose server acknowledgement and failed-send feedback");
assert.ok(html.includes("function bindHostLogin") && html.includes("clearGuestTokenFromUrl()"), "host login from a guest invite must bind the login handler and clear the guest token before redirect");
assert.ok(html.includes('if(accessToken){history.replaceState(null,"",clearGuestTokenFromUrl());location.reload();return;}'), "an already-authenticated host opening a guest invite must continue without re-entering credentials");
assert.ok(html.includes("frahoosh-board-lab.mhmardaneh43.workers.dev"), "shared-board Worker endpoint must be configured");
assert.ok(html.includes("./collaboration-worker/src/client.mjs"), "shared-board client module must be loaded");
assert.ok(html.includes('normalizedRole==="student"?String(profile?.display_name||"").trim()') && !html.includes('normalizedRole==="student"?"دانش‌آموز-"'), "student display names must use the server-returned official roster name");
assert.ok(classroomAuthorize.includes("studentDisplayName = rosterName") && classroomAuthorize.includes("profile.national_code") && classroomAuthorize.includes("student.class_name"), "student identity and class membership must resolve from the authenticated national-code roster record");
assert.ok(classroomAuthorize.includes("اطلاعات ثبت‌شده در فهرست کلاس همخوانی ندارد"), "missing or incomplete roster identity must be denied with a clear mismatch message");
assert.ok(html.includes('id="classFilesPanel"') && html.includes('id="classFileUploadForm"') && html.includes('id="classFilesList"'), "class members must have a file upload and shared file list");
assert.ok(html.includes('/functions/v1/classroom-files') && html.includes('uploadClassFileResumable(file)') && html.includes('classFilesRequest("list",null,{offset})'), "file upload and listing must use the authenticated server endpoint");
assert.ok(classroomFiles.includes("classroom-authorize") && classroomFileScope.includes("tenant_school_id") && classroomFileScope.includes("requestedRoomId") && classroomFileScope.includes("requestedScheduleEntryId"), "file access must re-check school, room and exact weekly schedule authorization on the server");
assert.ok(classroomFiles.includes('const isManager = ["manager", "مدیر", "مدیریت"].includes(role)') && html.includes('normalizedRole==="manager"'), "school managers must have scoped access to classroom files while testing");
assert.ok(classroomFileStorage.includes("createSignedUrl") && classroomFiles.includes("classroom-board-files") && classroomFiles.includes("15 * 1024 * 1024"), "class files must stay private, use expiring download URLs and enforce a size limit");
assert.ok(classroomFileStorage.includes("sortBy: { column: \"created_at\", order: \"desc\" }") && classroomFiles.includes("next_offset") && classroomFiles.includes("has_more"), "classroom file listing must expose bounded offset pagination without changing its authorization scope");
assert.ok(classroomFileStorage.includes('createSignedUploadUrl(path, { upsert: true })') && classroomFiles.includes('action === "prepare_upload"') && classroomFiles.includes('uploadId'), "resumable uploads must receive a server-signed, class-scoped object path only after file and roster authorization");
assert.ok(html.includes('tus-js-client@4.3.1') && html.includes('replace(".supabase.co",".storage.supabase.co")+"/storage/v1/upload/resumable"') && html.includes('chunkSize:6*1024*1024') && html.includes('upload.findPreviousUploads()'), "classroom file uploads must use pinned TUS resumable uploads with retry and resume support");
assert.ok(html.includes('headers:{"x-signature":prepared.upload.token}') && html.includes('fingerprint:()=>Promise.resolve(fingerprint)'), "TUS upload authorization must use the server-signed token and scope resume fingerprints to the signed-in user and class");
assert.ok(html.includes('id="classFilesMore"') && html.includes('loadClassFiles({append:true})') && html.includes("classFilesNextOffset"), "the classroom file panel must support loading subsequent pages without discarding already rendered files");
assert.ok(classroomFileStorage.includes("const eligible = (objects ?? []).filter") && classroomFileStorage.includes("await Promise.all(batch.map(async (object)"), "classroom file listing must sign download URLs in bounded parallel batches, not serially");
assert.ok(classroomFileStorageMigration.includes("15728640") && !classroomFileStorageMigration.includes("31457280"), "Storage bucket limit must match the 15 MiB enforced by the upload endpoint and UI");
assert.ok(html.includes("const schedule=Array.isArray(data.schedule)?data.schedule:[]"), "active classroom page must list weekly timetable entries");
assert.ok(html.includes("room.weekday") && html.includes("room.period_label"), "weekly timetable day and period must be visible");
assert.ok(html.includes("enterRoom(room,item.scheduleEntryId)"), "selected timetable entry id must be passed into classroom entry");
assert.ok(classroomAuthorize.includes("scheduledToday") && classroomAuthorize.includes("isClassroomBellActive(period, clock)") && classroomAuthorize.includes("manualDailyClassroomMode"), "non-target schools retain scheduled bell checks while Frahoosh uses its manager-controlled daily mode");
assert.ok(classroomAuthorize.includes("const schoolManager =") && classroomAuthorize.includes("schoolManager || (manualDailyClassroomMode") && classroomAuthorize.includes("isDailyActivationActive(entry.activated_at") && cSafeManagerEntry(classroomAuthorize), "school managers retain scoped test access and Frahoosh daily entry requires manager activation");
assert.ok(html.includes('?"manager":""') && html.includes('if(normalizedRole!=="manager")startBellTimer'), "manager classroom test sessions must not be treated as teacher/student bell-limited sessions");
assert.ok(classroomAuthorize.includes("Number(entry.schedule_entry_id) === requestedEntryId"), "server must bind the requested room to the exact weekly schedule entry");
assert.ok(classroomManagement.includes('action === "set_daily_schedule_enabled"') && classroomManagement.includes("if (!schoolManager)") && classroomManagement.includes("isManualDailyClassroomSchool"), "daily activation and deactivation must be restricted to the school manager and FRAH001");
assert.ok(classroomManagementPage.includes("manual_daily_mode") && classroomManagementPage.includes("فعال‌سازی روزانه همه کلاس‌ها") && classroomManagementPage.includes("غیرفعال‌سازی روزانه همه کلاس‌ها") && classroomManagementPage.includes("data-daily-entry-toggle"), "manager page must expose global and per-session daily controls only when enabled for the target school");
assert.ok(!/JitsiMeetExternalAPI|meet\\.jit\\.si|jitsiApi/i.test(html), "active classroom page must not load or call Jitsi");
function cSafeManagerEntry(source){return source.includes("!matchingEntry.is_active && !schoolManager");}
console.log("Validated " + inlineScripts + " inline script(s) in active classroom page.");

assert.ok(html.includes('id="participantsPanel"') && html.includes('id="participantsList"') && html.includes('فعال') && html.includes('غیرفعال'), "all class participants must appear in one roster with active/inactive status");
assert.ok(html.includes("function renderBoardParticipants") && html.includes("classRoster") && html.includes('message.type==="participant.left"'), "roster status must update from live collaboration presence while retaining inactive class members");
assert.ok(html.includes('normalizedRole==="student"&&!adHoc') && html.includes("new BoardCollaborationClient") && html.includes("boardCollab.connect"), "authenticated students must join the same read-only collaborative whiteboard as the teacher");
assert.ok(classroomAuthorize.includes("class_participants: classParticipants") && classroomAuthorize.includes('admin.from("students").select("*")'), "server must return the official roster for the exact scheduled class");
assert.ok(html.includes('id="classFileUploadForm"') && html.includes('id="classFileSend"'), "classroom must provide a dedicated shared-file upload panel");

assert.ok(html.includes('type:"permission.set"') && html.includes('["teacher","manager"].includes(boardRole)&&person.role==="student"'), "managers and teachers must retain the ability to grant or revoke whiteboard writing permission without adding extra participant cards");

assert.ok(html.includes('id="bellCountdown"') && html.includes("function startBellTimer") && html.includes("function stopBellTimer"), "scheduled classroom must show and clean up its fixed-bell countdown");
assert.ok(html.includes('postFunction("classroom-authorize",{room_id:bellRoomId,schedule_entry_id:bellScheduleEntryId,active_role:bellRole})') && html.includes("۵ دقیقه تا پایان زنگ باقی مانده است"), "classroom timer must revalidate the bell with the server and warn five minutes before end");
assert.ok(classroomAuthorize.includes("isClassroomBellActive(period, clock)") && classroomAuthorize.includes("bell_end_at: manualDailyClassroomMode") && classroomAuthorize.includes("getDailyActivationEndAt"), "server authorization must retain fixed bell windows elsewhere and return the 50-minute manual deadline for Frahoosh");

assert.ok(html.includes('function beginAttendance') && html.includes('function closeAttendance') && html.includes('/functions/v1/classroom-attendance'), "scheduled teacher and student sessions must open, heartbeat and close server attendance records");
assert.ok(classroomAttendance.includes("resolveAuthorizedAttendanceScope") && classroomAttendance.includes("classroom_group_id: attendanceScope.groupId"), "attendance group IDs must come only from the trusted authorization scope");
assert.doesNotMatch(classroomAttendance, /body\\s*\\??\\.\\s*(?:class_name|classroom_group_id)/, "browser input must not override attendance class or group labels");
assert.ok(html.includes('RoomEvent.ActiveSpeakersChanged') && html.includes('activityAudioSeconds') && html.includes('instrumentBoardActivity'), "teacher activity metrics must use local audio-level signals and actual board actions");
assert.ok(html.includes('activityFileUploads') && html.includes('activityFileDownloads'), "teacher file usage events must be counted separately from file-reading duration");

assert.ok(html.includes("activityAudioSeconds+=1") && !html.includes("activityAudioSeconds+=20"), "audio speaking duration must be accumulated once per second without heartbeat double counting");
assert.ok(html.includes("activityFileDownloads+=1") && !html.includes("activityFileOpens+=1;activityFileDownloads+=1"), "file downloads must not be double-counted as both open and download");

assert.match(html, /#roomList\s+\.room\{[^}]*background:#1a2940;[^}]*color:#fff/, "authorized classroom cards must use dark surfaces and white readable text");
assert.match(html, /#roomList \.room:disabled\{[^}]*background:#26384d;[^}]*color:#fff;[^}]*opacity:1/, "disabled classroom cards must retain full-opacity white text on a dark surface");
assert.match(html, /\.whiteboard-tools button,\.whiteboard-pages button\{[^}]*background:#1a2940;[^}]*color:#fff/, "whiteboard controls must use dark buttons with white labels");

assert.ok(html.includes("livekit-client@2.15.6") && html.includes("credentials.server_url") && html.includes("credentials.token"), "active classroom page must connect to LiveKit using server-issued credentials");
assert.ok(html.includes("new Room({adaptiveStream:true,dynacast:true,audioCaptureDefaults:{echoCancellation:true,noiseSuppression:true,autoGainControl:true}})") && html.includes("livekitRoom.connect(credentials.server_url,credentials.token"), "active classroom must establish a real LiveKit room connection with explicit audio processing defaults");
assert.ok(html.includes("echoCancellation:true") && html.includes("noiseSuppression:true") && html.includes("autoGainControl:true"), "microphone capture must explicitly request echo cancellation, noise suppression, and automatic gain control");
assert.ok(html.includes("function startBellTimer") && html.includes("bellRecheckTimer=setInterval"), "scheduled room access must be periodically revalidated");
assert.ok(html.includes("RoomEvent.TrackSubscribed") && html.includes("RoomEvent.TrackUnsubscribed") && html.includes("track.attach()"), "remote LiveKit audio and video tracks must be attached and cleaned up");
assert.ok(html.includes("setMicrophoneEnabled(false)") && html.includes("setCameraEnabled(false)"), "microphone and camera must start disabled for every participant");
assert.ok(html.includes("RoomEvent.AudioPlaybackStatusChanged") && html.includes("livekitRoom.startAudio()") && html.includes('id="audioStart"'), "mobile browsers must have a user-gesture audio playback recovery control");
assert.ok(html.includes('element.muted=false;element.volume=1;element.setAttribute("playsinline","")') && html.includes('clipPath:"inset(50%)"'), "remote audio elements must remain playable on mobile browsers without display:none");
assert.ok(html.includes('const playback=element.play()') && html.includes('playback.catch(()=>showAudioPlaybackControl())'), "a rejected remote audio autoplay attempt must expose the user-gesture playback control");
assert.ok(html.includes('await livekitRoom.startAudio()') && html.includes('for(const element of $("meetingMount").querySelectorAll("audio"))') && html.includes('await element.play()'), "the playback recovery control must unlock LiveKit audio and retry every attached remote audio element");
assert.ok(html.includes("RoomEvent.Reconnecting") && html.includes("RoomEvent.Reconnected") && html.includes("RoomEvent.TrackSubscriptionFailed"), "LiveKit reconnect and subscription failures must be visible to classroom users");
assert.ok(html.includes("localParticipant?.connectionQuality") && html.includes("recoveredQuality===\"good\"||recoveredQuality===\"excellent\"") && html.includes("livekitRoom===mediaRoom&&lowBandwidthAuto&&lowBandwidthMode"), "a recovered good LiveKit connection must exit automatic low-bandwidth mode even when no new quality-change event arrives");
assert.ok(boardClient.includes("maxInitialConnectAttempts") && boardClient.includes("async connectOnce") && boardClient.includes("scheduleReconnect"), "the shared board must retry transient initial failures and reconnect after an established session drops");
assert.ok(boardClient.includes("this.pendingOps") && boardClient.includes("this.outboundQueue") && boardClient.includes("board.state.request"), "board operations must be acknowledged, queued while offline, and resynchronized after reconnect");
assert.ok(html.includes("attendanceJoinRetryTimer") && html.includes("beginAttendance(attendanceRoomId,attendanceScheduleEntryId,attendanceRole)") && html.includes("ثبت دفتر حضور موقتاً قطع شده"), "failed initial attendance joins must retry without losing the session id");
assert.ok(html.includes("مهلت اتصال رسانه به پایان رسید") && html.includes("اتصال رسانه برقرار شد · کلاس آماده است") && !html.includes('$("status").textContent="در حال اتصال به جلسهٔ LiveKit…"'), "media connection must time out clearly and not overwrite its success status");
assert.ok(html.includes("setScreenShareEnabled(!screenOn)") && html.includes("publishData(payload,{reliable:true})"), "LiveKit screen sharing and teacher camera-permission signaling must be wired");
assert.ok(realtimeTokenFunction.includes('import { createLiveKitRoom, createLiveKitParticipantToken }') && (realtimeTokenFunction.match(/createLiveKitParticipantToken/g)||[]).length===4, "all three authorization paths must issue LiveKit participant tokens");
assert.ok(realtimeTokenFunction.includes("await createLiveKitRoom(roomName)") && realtimeTokenFunction.includes("await createLiveKitRoom(meetingRoomName)"), "authorized LiveKit rooms must be created or safely reused before issuing tokens");
assert.ok(realtimeTokenFunction.includes("const classTtl = Math.min(3600, bellRemainingSeconds)") && realtimeTokenFunction.includes("if (remainingSeconds < 60)") && realtimeTokenFunction.includes("if (remaining < 60)"), "LiveKit tokens must never outlive their scheduled bell or invitation validity window");
assert.ok(realtimeTokenFunction.includes("camera: isTeacher || isManager") && livekitHelper.includes("options.camera === false") && livekitHelper.includes("[TrackSource.MICROPHONE]"), "scheduled student tokens must not grant camera publishing before server authorization");
assert.ok(classroomMediaControl.includes("classroom-authorize") && classroomMediaControl.includes("class_participants") && classroomMediaControl.includes("setLiveKitParticipantCameraPermission") && classroomMediaControl.includes("targetUserId"), "camera permissions must be updated server-side only for students in the authorized class roster");
assert.ok(realtimeTokenFunction.includes("microphone: !isStudent") && realtimeTokenFunction.includes('microphone: requestedRole !== "student"'), "student microphone publishing must be denied by default for scheduled and ad-hoc class tokens");
assert.ok(classroomMediaControl.includes('media_type') && classroomMediaControl.includes('mediaType === "microphone"') && classroomMediaControl.includes("setLiveKitParticipantMicrophonePermission"), "teacher microphone permission must be changed through the authenticated server endpoint");
assert.ok(html.includes("function setStudentMicrophonePermission") && html.includes('media_type:"microphone",allowed'), "teacher roster must expose server-backed individual student microphone permission controls");
assert.ok(html.includes('type:"microphone_permission",allowed') && html.includes('message.type==="microphone_permission"'), "microphone permission updates must be delivered to and handled by the selected student");
assert.ok(html.includes('micButton.textContent=granted?"قطع میکروفن":"اجازهٔ صحبت"'), "teacher roster must show the current in-session microphone grant state");
assert.ok(html.includes('microphoneAllowed=normalizedRole!=="student"') && html.includes('$("micToggle").disabled=!microphoneAllowed'), "students must not be able to turn on the microphone before teacher authorization");
assert.ok(html.includes('for(const userId of [...studentMicrophoneGrants])'), "normal teacher exit must attempt to revoke outstanding student microphone grants");
assert.ok(realtimeTokenFunction.includes("microphone: !isStudent") && realtimeTokenFunction.includes('microphone: requestedRole !== "student"') && livekitHelper.includes("options.microphone === false"), "student microphone publishing must be denied by default in both classroom and ad-hoc tokens");
assert.ok(classroomMediaControl.includes('media_type') && classroomMediaControl.includes('mediaType === "microphone"') && classroomMediaControl.includes("setLiveKitParticipantMicrophonePermission") && classroomMediaControl.includes('mediaType === "microphone" && (!targetUserId'), "microphone permission must be server-controlled and require a specific student target");
assert.ok(livekitHelper.includes("updateLiveKitParticipantPublishSourcePermission") && livekitHelper.includes("new Set<TrackSource>(currentSources)") && livekitHelper.includes("nextSources.add(source)") && livekitHelper.includes("nextSources.delete(source)") && livekitHelper.includes("TrackSource.CAMERA, allowed") && livekitHelper.includes("TrackSource.MICROPHONE, allowed"), "camera and microphone updates must preserve each other and change only their own publish source");
assert.ok(livekitHelper.includes("new RoomServiceClient") && livekitHelper.includes("mutePublishedTrack"), "camera permission revocation must update LiveKit participant permissions and mute an existing camera track");
assert.ok(html.includes('postFunction("classroom-media-control"') && html.includes('active_role:activeClassroomRole'), "teacher and same-school manager camera controls must call the server authorization endpoint");

assert.match(html, /\.whiteboard-tools button\.active\{[^}]*background:#075e63;[^}]*color:#fff/, "active whiteboard tool must remain distinguishable with white readable text");

assert.ok(html.includes('id="lowBandwidthToggle"') && html.includes('$("lowBandwidthToggle").addEventListener("click"'), "classroom must expose a manual low-bandwidth mode control");
assert.ok(html.includes("RoomEvent.ConnectionQualityChanged") && html.includes('quality==="poor"||quality==="lost"') && html.includes('quality==="good"||quality==="excellent"'), "LiveKit local connection quality must automatically enable low-bandwidth mode and recover after stable quality");
assert.ok(html.includes('publication.setSubscribed(!next)') && html.includes('publication.setSubscribed(false)'), "low-bandwidth mode must stop remote video subscriptions and prevent newly published video from consuming bandwidth");
assert.ok(html.includes('await livekitRoom.localParticipant.setCameraEnabled(false)') && html.includes("صدای کلاس و تخته حفظ می‌شوند"), "low-bandwidth mode must stop local camera while preserving audio and shared-board transport");
const lowBandwidthHandler = html.match(/async function applyLowBandwidthMode\(enabled\)\{([\s\S]*?)\n\}/)?.[1] || "";
assert.ok(lowBandwidthHandler.includes('setCameraEnabled(false)') && !lowBandwidthHandler.includes('setMicrophoneEnabled'), "low-bandwidth mode may disable camera but must never mute or disable the microphone");

assert.match(html, /const mediaRoom=livekitRoom;\s*mediaRoom\.on\(RoomEvent\.Disconnected,\(\)=>\{\s*(?:\/\/[^\n]*\n\s*)?if\(livekitRoom!==mediaRoom\)return;\s*livekitRoom=null;\s*void leaveRoom\("connection-lost"\);\s*\}\);/, "unexpected LiveKit disconnections must return the user to the class list and permit re-entry");
const leaveRoomHandler = html.match(/async function leaveRoom\(reason="manual"\)\{([\s\S]*?)\n\}/)?.[1] || "";
assert.ok(leaveRoomHandler.includes("const roomToDisconnect=livekitRoom;") && leaveRoomHandler.includes("livekitRoom=null;") && leaveRoomHandler.includes("await roomToDisconnect.disconnect()"), "intentional leave must detach the active room before disconnecting so it is not mistaken for a network failure");
assert.ok(leaveRoomHandler.includes('$("roomList").querySelectorAll("button").forEach(button=>button.disabled=false)') && leaveRoomHandler.includes('$("selector").classList.remove("hidden")') && leaveRoomHandler.includes("connection-lost"), "after an unexpected disconnect, classroom selection must become available again with a clear status");
assert.ok(leaveRoomHandler.includes("boardPages=[[]]") && leaveRoomHandler.includes("boardItems=boardPages[0]") && leaveRoomHandler.includes("boardParticipants=[]"), "leaving a class must clear the previous room's board and participant state before another room is opened");

assert.ok(html.includes('await leaveRoom("connection-lost");') && html.includes('const message=error.message||"اتصال به کلاس انجام نشد."'), "failed room entry after partial setup must clean up the media and board, restore class selection, and preserve the actual error message");


assert.ok(html.includes('await enterRoom(data.room,requestedScheduleEntryId);return;'), "a timetable click with a verified room must connect directly without a second confirmation click");
assert.ok(html.includes('#meetingPanel:not(.hidden){display:grid;') && html.includes('grid-template-areas:"heading heading" "media participants" "board board" "toolbar toolbar"') && html.includes('"participants" "board" "toolbar"') && html.includes('#classChatPanel{position:fixed;'), "the whiteboard must use the full content width while chat opens as an overlay without reserving layout space");
assert.ok(html.includes('#classFilesPanel[hidden]{display:none!important}') && html.includes('id="classFilesPanel" aria-label="ارسال و دریافت فایل‌های کلاس" hidden') && html.includes('$("classFilesPanel").hidden=true') && html.includes('panel.hidden=!opening') && html.includes('#classFilesPanel{position:fixed;'), "class files must remain natively hidden until the toolbar opens the floating overlay");
assert.ok(html.includes('beginAttendance(Number(room.id),Number(scheduleEntryId),normalizedRole)') && html.includes('},20000);'), "attendance must start after the authenticated LiveKit connection and refresh every 20 seconds");
assert.ok(classroomAttendance.includes('admin.auth.getUser(bearer)') && classroomAttendance.includes('auth_user_id: authData.user.id') && classroomAttendance.includes('classroom-authorize'), "attendance must be tied to the authenticated Supabase user and revalidated class membership, not a typed display name");

assert.ok(html.includes('id="board-quick-tools"') || html.includes('class="board-quick-tools"'), "mobile whiteboard must expose a compact primary toolbar at the top");
assert.ok(html.includes('class="board-more-tools"') && html.includes('ابزارهای بیشتر'), "advanced whiteboard controls must be tucked into an expandable section instead of crowding the screen");
assert.ok(!html.includes("requestClassroomLandscape") && !html.includes("releaseClassroomLandscape"), "mobile class entry and exit must not request or release a forced orientation mode");
assert.ok(!html.includes('screen.orientation?.lock') && !html.includes("requestFullscreen") && !html.includes("exitFullscreen"), "classroom must preserve the phone's natural portrait orientation and must not force fullscreen");
assert.ok(html.includes('#meetingPanel>.toolbar{position:fixed;left:0;right:0;bottom:0;') && html.includes('calc(70px + env(safe-area-inset-bottom))'), "mobile media controls must remain in a fixed bottom toolbar with safe-area spacing");
assert.ok(html.includes('@media(max-width:900px){') && html.includes('inset:58px 0 calc(70px + env(safe-area-inset-bottom))') && html.includes('#whiteboard{order:1;display:block;flex:1 1 0'), "mobile portrait and landscape must give the whiteboard the full reserved space between independent toolbars");

assert.ok(html.includes('id="boardPen" class="active icon-only"') && html.includes('title="قلم">🖋️</button>'), "primary whiteboard tools must use the requested compact pen icon instead of a visible text label");
assert.ok(html.includes('id="boardEraser" class="icon-only"') && html.includes('title="پاک‌کن">🧹</button>') && html.includes('id="boardUndo" class="icon-only"'), "eraser and undo controls must use the requested icons while preserving accessible labels");
assert.ok(html.includes('<summary aria-label="ابزارهای بیشتر" title="ابزارهای بیشتر">⋯</summary>') && html.includes('id="boardClear" class="icon-only"'), "advanced tools and destructive action must remain compact and accessible");
assert.ok(html.includes('.whiteboard-tools .icon-only{flex:0 0 40px;width:40px;height:40px;min-width:40px;') && html.includes('display:inline-flex;align-items:center;justify-content:center'), "icon controls must have consistent touch-friendly dimensions on mobile");


assert.ok(html.includes('position:fixed;top:0;left:0;right:0;height:54px') && html.includes('position:fixed;left:0;right:0;bottom:0;height:calc(70px + env(safe-area-inset-bottom))'), "mobile whiteboard controls must use independent fixed top and bottom toolbars");
assert.ok(html.includes('position:fixed;inset:58px 0 calc(70px + env(safe-area-inset-bottom))') && html.includes('height:100dvh;display:block;overflow:hidden'), "mobile whiteboard must occupy the full area between the fixed toolbars without scrolling with them");
assert.ok(html.includes('id="boardSavePng"') && html.includes('function saveWhiteboardPage()') && html.includes('canvas.toDataURL("image/png")'), "save-page toolbar action must export the current whiteboard page as PNG");
assert.ok(html.includes('id="boardRosterToggle"') && html.includes('id="boardPermissionToggle"') && html.includes('id="boardFilesToggle"') && html.includes('id="boardSettingsToggle"'), "bottom toolbar must expose roster, student permissions, class files, and settings shortcuts");
assert.ok(html.includes('class="chat-panel hidden" id="classChatPanel"') && html.includes('id="boardChatToggle"') && html.includes('$("boardChatToggle").addEventListener("click"'), "chat must stay off the whiteboard by default and open only from its dedicated toolbar control");
assert.ok(html.includes('id="eraserSizeControl"') && html.includes('id="boardEraserSize" type="range" min="16" max="80" step="4" value="40"') && html.includes('classList.toggle("visible",mode==="eraser")') && html.includes('size:boardMode==="eraser"?Number($("boardEraserSize").value):Number($("boardSize").value)'), "eraser must expose its own larger adjustable size and apply it to the actual shared eraser stroke");
assert.ok(boardWorker.includes('["teacher", "student", "manager"].includes(requestedRole)') && boardWorker.includes('? "manager" : ""'), "same-school managers must be accepted by scheduled board and shared-file authorization");
assert.ok(html.includes('id="boardSize"') && html.includes('id="boardColor"') && html.includes('id="boardEraser"') && html.includes('id="boardImportFile"'), "top toolbar must group pen size, color, eraser, and PDF/image import together");
assert.ok(html.includes('button:focus-visible::after') && html.includes('content:attr(title)'), "touch/focus on icon-only tools must reveal their accessible tool name");
