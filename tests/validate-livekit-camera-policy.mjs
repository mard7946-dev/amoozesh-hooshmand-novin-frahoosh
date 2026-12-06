import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const helper = readFileSync("supabase/functions/_shared/livekit.ts", "utf8");
const tokenFunction = readFileSync("supabase/functions/classroom-realtime-token/index.ts", "utf8");
const classroom = readFileSync("classroom/realtime.html", "utf8");

// Restore the pre-09:49 classroom camera policy: camera publishing is available
// to all participants, while microphone and screen-share permissions keep
// their original independent behavior.
assert.doesNotMatch(helper, /camera\?: boolean/, "The 09:00 token helper must not introduce a separate camera restriction");
assert.match(helper, /options\.screenShare\s*\?\s*\[TrackSource\.CAMERA,\s*TrackSource\.MICROPHONE,\s*TrackSource\.SCREEN_SHARE\]\s*:\s*\[TrackSource\.CAMERA,\s*TrackSource\.MICROPHONE\]/, "Camera and microphone publishing must use the original participant policy");
assert.match(tokenFunction, /host: isTeacher \|\| isManager, screenShare: isTeacher \|\| isManager, role, ttlSeconds: 3600/, "Scheduled classrooms must retain their original host and screen-share grants");
assert.doesNotMatch(tokenFunction, /camera:\s*isTeacher/, "Scheduled classrooms must not restrict camera publishing to teachers");

assert.match(classroom, /<script src="https:\/\/cdn\.jsdelivr\.net\/npm\/livekit-client@2\.23\.0\/dist\/livekit-client\.umd\.min\.js"><\/script>/, "The browser SDK must remain pinned to the verified 2.23.0 version");
assert.match(classroom, /<button id="cameraToggle" type="button">/, "The camera control must remain available to every participant");
assert.doesNotMatch(classroom, /function isTeacherRole\(|cameraAllowed=|VideoPresets\?\.h360|frameRate:15/, "Teacher-only and forced low-bandwidth camera overrides must be absent");
assert.match(classroom, /setCameraEnabled\(cameraOn\)/, "Camera must use the original SDK default quality settings");
assert.match(classroom, /new sdk\.Room\(\{adaptiveStream:true,dynacast:true\}\)/, "Adaptive Stream and Dynacast must remain enabled");
assert.match(classroom, /setMicrophoneEnabled\(false\)/, "Microphone initialization must remain unchanged");
assert.match(classroom, /const BOARD_TOPIC="frahoosh-whiteboard-v1"/, "Whiteboard data channel must remain unchanged");

const scripts = [...classroom.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1])
  .filter((script) => script.trim());
assert.equal(scripts.length, 1, "Expected one inline classroom script");
for (const script of scripts) new Function(script);

console.log("09:00 LiveKit classroom settings checks passed.");
