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

console.log("Classroom microphone state and role publishing checks passed.");
