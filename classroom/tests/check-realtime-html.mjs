import fs from "node:fs";
import assert from "node:assert/strict";

const html = fs.readFileSync(new URL("../realtime.html", import.meta.url), "utf8");
const realtimeTokenFunction = fs.readFileSync(new URL("../../supabase/functions/classroom-realtime-token/index.ts", import.meta.url), "utf8");
let inlineScripts = 0;
for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  if (!match[1].trim()) continue;
  new Function(match[1]);
  inlineScripts += 1;
}
assert.ok(inlineScripts > 0, "active classroom page must contain executable JavaScript");
assert.ok(html.includes("https://meet.jit.si/external_api.js"), "Jitsi IFrame API must be loaded");
assert.ok(html.includes("frahoosh-board-lab.mhmardaneh43.workers.dev"), "shared-board Worker endpoint must be configured");
assert.ok(html.includes("./collaboration-worker/src/client.mjs"), "shared-board client module must be loaded");
assert.ok(html.includes('normalizedRole==="student"?"دانش‌آموز-"'), "student names must be pseudonymized in public Jitsi rooms");
assert.ok(!/livekit-client|LivekitClient|liveRoom/i.test(html), "active classroom page must not load or call LiveKit");
assert.ok(!/createLiveKitParticipantToken|livekit/i.test(realtimeTokenFunction), "Jitsi authorization function must not depend on LiveKit");
console.log("Validated " + inlineScripts + " inline script(s) in active classroom page.");
