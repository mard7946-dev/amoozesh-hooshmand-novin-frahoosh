import fs from "node:fs";

const files = ["../jitsi-classroom-v2.html", "../../../classroom/realtime.html"];
let checked = 0;
for (const file of files) {
  const html = fs.readFileSync(file, "utf8");
  for (const match of html.matchAll(/<script(?:\\s[^>]*)?>([\\s\\S]*?)<\\/script>/gi)) {
    if (!match[1].trim()) continue;
    new Function(match[1]);
    checked += 1;
  }
  if (file.includes("classroom/realtime.html")) {
    if (html.includes("livekit-client") || html.includes("LivekitClient")) throw new Error("LiveKit remains in the active classroom page");
    if (!html.includes("https://meet.jit.si/external_api.js")) throw new Error("Jitsi IFrame API is missing from the active classroom page");
    if (!html.includes("frahoosh-board-lab.mhmardaneh43.workers.dev")) throw new Error("Active board Worker endpoint is missing");
  }
}
if (checked < 2) throw new Error("Expected inline scripts in prototype and active classroom page");
console.log("Validated " + checked + " inline script(s) across prototype and active classroom page.");
