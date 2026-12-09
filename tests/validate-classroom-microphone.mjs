import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../classroom/realtime.html", import.meta.url), "utf8");
const helper = await readFile(new URL("../supabase/functions/_shared/livekit.ts", import.meta.url), "utf8");

assert.match(html, /localParticipant\.isMicrophoneEnabled/, "UI must read LiveKit's actual microphone state");
assert.match(html, /await participant\.setMicrophoneEnabled\(requested\)/, "microphone activation must be awaited");
assert.match(html, /وضعیت میکروفن پس از درخواست تغییر نکرد/, "UI must detect a failed state transition");
assert.match(html, /فعال‌سازی میکروفن ناموفق بود:/, "device and permission errors must be surfaced");
assert.doesNotMatch(html, /setMicrophoneEnabled\(!micOn\)\.then\(enabled=>\{micOn=enabled/, "SDK return value must not be treated as a boolean state");

assert.match(helper, /options\.camera === false\s*\? \[TrackSource\.MICROPHONE\]/, "camera-disabled participants must retain microphone publishing permission");
assert.match(helper, /\[TrackSource\.CAMERA, TrackSource\.MICROPHONE\]/, "camera-enabled participants must also retain microphone publishing permission");

console.log("Classroom microphone state and role publishing checks passed.");
