import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../classroom/realtime.html", import.meta.url), "utf8");
const helper = await readFile(new URL("../supabase/functions/_shared/livekit.ts", import.meta.url), "utf8");

assert.match(html, /localParticipant\.isMicrophoneEnabled/, "UI must read LiveKit's actual microphone state");
assert.match(html, /await participant\.setMicrophoneEnabled\(requested\)/, "microphone activation must be awaited");
assert.match(html, /وضعیت میکروفن پس از درخواست تغییر نکرد/, "UI must detect a failed state transition");
assert.match(html, /فعال‌سازی میکروفن ناموفق بود:/, "device and permission errors must be surfaced");
assert.doesNotMatch(html, /setMicrophoneEnabled\(!micOn\)\.then\(enabled=>\{micOn=enabled/, "SDK return value must not be treated as a boolean state");

assert.match(helper, /options\.camera === false/, "camera publishing must be independently configurable");
assert.match(helper, /options\.microphone === false/, "microphone publishing must be independently configurable");
assert.match(helper, /options\.microphone === false \? \[\] : \[TrackSource\.MICROPHONE\]/, "a denied microphone must not appear in allowed publish sources");
assert.match(helper, /setLiveKitParticipantMicrophonePermission/, "server must support revoking and granting microphone permission");
assert.match(helper, /updateLiveKitParticipantPublishSourcePermission/, "camera and microphone permission updates must share a source-preserving server helper");
assert.match(helper, /new Set<TrackSource>\(currentSources\)/, "media permission changes must preserve the other currently allowed publish sources");
assert.match(helper, /nextSources\.add\(source\)/, "granting one media source must add only that source");
assert.match(helper, /nextSources\.delete\(source\)/, "revoking one media source must remove only that source");
assert.match(helper, /TrackSource\.CAMERA, allowed/, "camera changes must modify only camera permission");
assert.match(helper, /TrackSource\.MICROPHONE, allowed/, "microphone changes must modify only microphone permission");
const tokenFunction = await readFile(new URL("../supabase/functions/classroom-realtime-token/index.ts", import.meta.url), "utf8");
const mediaControl = await readFile(new URL("../supabase/functions/classroom-media-control/index.ts", import.meta.url), "utf8");
assert.match(tokenFunction, /microphone: !isStudent/, "scheduled student tokens must deny microphone publishing by default");
assert.match(tokenFunction, /microphone: requestedRole !== "student"/, "ad-hoc student tokens must deny microphone publishing by default");
assert.match(mediaControl, /mediaType === "microphone" && \(!targetUserId/, "microphone permission changes must require one explicit target student");
assert.match(mediaControl, /setLiveKitParticipantMicrophonePermission/, "media control must route microphone changes through the server-side LiveKit helper");
assert.match(mediaControl, /rosterIds\.has\(targetUserId\)/, "microphone permission must be limited to the authorized class roster");
assert.match(html, /microphoneAllowed=normalizedRole!==\"student\"/, "students must start with the microphone control disabled");
assert.match(html, /media_type:\"microphone\",allowed/, "teacher UI must call the server microphone permission endpoint");
assert.match(html, /type:\"microphone_permission\",allowed/, "teacher UI must notify only the selected student after server authorization");
assert.match(html, /person\.role===\"student\"&&livePerson\?\.userId/, "per-student microphone controls must be attached only to connected roster students");
assert.match(html, /setStudentMicrophonePermission\(userId,!granted,micButton\)/, "teacher must be able to grant and revoke an individual student's microphone");
assert.match(html, /else if\(livekitRoom\.localParticipant\.isMicrophoneEnabled\)/, "a student must turn off their microphone immediately when permission is revoked");
assert.match(html, /for\(const userId of \[\.\.\.studentMicrophoneGrants\]\)/, "normal teacher exit must attempt to revoke outstanding student microphone grants");


const mediaExpiry = await readFile(new URL("../supabase/functions/classroom-media-permission-expiry/index.ts", import.meta.url), "utf8");
const mediaMigration = await readFile(new URL("../supabase/migrations/20261210130000_classroom_microphone_permission_leases.sql", import.meta.url), "utf8");
const supabaseConfig = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");
assert.match(mediaControl, /classroom_media_permission_leases/, "teacher microphone grants must persist a server-side lease");
assert.match(mediaControl, /durationSeconds[\s\S]*<= 90/, "microphone lease duration must have a strict server-side upper bound");
assert.match(mediaControl, /expires_at: expiresAt/, "the server must return the authoritative microphone expiry");
assert.match(mediaExpiry, /x-frahoosh-cron-secret/, "expiry worker must authenticate the internal scheduler");
assert.match(mediaExpiry, /setLiveKitParticipantMicrophonePermission\(roomName, identity, false\)/, "expiry worker must revoke LiveKit microphone publishing");
assert.match(mediaExpiry, /\.lte\("expires_at", nowIso\)/, "expiry worker must only process due leases");
assert.match(mediaExpiry, /status: "revoking"/, "expiry worker must claim due leases before revocation");
assert.match(mediaExpiry, /staleRevokingBefore[\s\S]*\.lt\("updated_at", staleRevokingBefore\)/, "expiry worker must recover interrupted revocation claims");
assert.match(mediaMigration, /create table if not exists public\.classroom_media_permission_leases/, "migration must create persistent lease storage");
assert.match(mediaMigration, /cron\.schedule\([\s\S]*'15 seconds'/, "migration must schedule independent server-side expiry checks");
assert.match(mediaMigration, /net\.http_post/, "cron must invoke the expiry Edge Function");
assert.match(mediaMigration, /revoke all on public\.classroom_media_permission_leases from anon, authenticated/, "lease table must not be accessible to client roles");
assert.match(mediaMigration, /revoke all on public\.classroom_media_expiry_config from anon, authenticated/, "cron credential must not be accessible to client roles");
assert.match(supabaseConfig, /\[functions\.classroom-media-permission-expiry\][\s\S]*verify_jwt = false/, "internal expiry function must use its own cron-secret authentication");
assert.match(html, /expires_at:allowed\?permissionResult\.expires_at:null/, "student notification must carry the server-issued expiry");
assert.match(html, /microphonePermissionTimer=setTimeout/, "student UI must close the microphone control at the lease deadline");
assert.match(html, /مهلت اجازهٔ صحبت پایان یافت/, "student must see that the speaking permission expired");

console.log("Classroom microphone state, server leases, and expiry checks passed.");
