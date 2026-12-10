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
assert.match(helper, /canPublishSources: allowed \? \[TrackSource\.MICROPHONE\] : \[\]/, "microphone grant must be limited to microphone and revoke must remove publish sources");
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
assert.match(html, /if\(!microphoneAllowed&&livekitRoom\.localParticipant\.isMicrophoneEnabled\)/, "a student must turn off their microphone immediately when permission is revoked");
assert.match(html, /for\(const userId of \[\.\.\.studentMicrophoneGrants\]\)/, "normal teacher exit must attempt to revoke outstanding student microphone grants");

console.log("Classroom microphone state and role publishing checks passed.");
