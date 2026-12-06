import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const helper = readFileSync("supabase/functions/_shared/livekit.ts", "utf8");
const tokenFunction = readFileSync("supabase/functions/classroom-realtime-token/index.ts", "utf8");
const classroom = readFileSync("classroom/realtime.html", "utf8");

assert.match(helper, /camera\?: boolean/, "LiveKit token helper must support independent camera permission");
assert.match(helper, /const publishSources = \[TrackSource\.MICROPHONE\]/, "Microphone publishing must remain available");
assert.match(helper, /if \(options\.camera !== false\) publishSources\.push\(TrackSource\.CAMERA\)/, "Camera source must be independently restrictable");
assert.match(helper, /if \(options\.screenShare\) publishSources\.push\(TrackSource\.SCREEN_SHARE\)/, "Existing screen-share source must remain independently available");
assert.match(tokenFunction, /camera: isTeacher/, "Only teachers may publish camera in scheduled classrooms");

assert.match(classroom, /<button id="cameraToggle" class="hidden"/, "Camera control must be hidden until the participant role is known");
assert.match(classroom, /function isTeacherRole\(/, "Teacher roles must be recognized consistently");
assert.match(classroom, /cameraAllowed=isTeacherRole\(profile\?\.role\|\|activeRole\)/, "Camera control must only be exposed to teachers");
assert.match(classroom, /if\(!liveRoom\|\|!isTeacherRole\(profile\?\.role\|\|activeRole\)\)return/, "Client-side camera action must reject non-teachers");
assert.match(classroom, /setCameraEnabled\(cameraOn\)/, "Camera must use the SDK default quality settings");
assert.doesNotMatch(classroom, /VideoPresets\?\.h360\?\.resolution|frameRate:15/, "No forced low-resolution or frame-rate override should remain");
assert.match(classroom, /new sdk\.Room\(\{adaptiveStream:true,dynacast:true\}\)/, "Existing Adaptive Stream and Dynacast settings must remain enabled");
assert.match(classroom, /setMicrophoneEnabled\(false\)/, "Existing microphone initialization must remain intact");
assert.match(classroom, /const BOARD_TOPIC="frahoosh-whiteboard-v1"/, "Existing whiteboard data channel must remain intact");

const scripts = [...classroom.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)]
  .map((match) => match[1])
  .filter((script) => script.trim());
assert.equal(scripts.length, 1, "Expected one inline classroom script");
for (const script of scripts) new Function(script);

console.log("LiveKit teacher-only camera policy checks passed.");
