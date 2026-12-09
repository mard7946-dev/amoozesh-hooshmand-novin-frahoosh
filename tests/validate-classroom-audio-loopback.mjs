import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const html = await readFile(new URL("../classroom/realtime.html", import.meta.url), "utf8");
assert.match(html, /RoomEvent\.TrackSubscribed,\(track,publication,participant\)=>attachTrack\(track,participant\)/, "remote audio/video subscriptions must remain attached");
assert.match(html, /RoomEvent\.LocalTrackPublished,\(publication,participant\)=>\{if\(participant===livekitRoom\.localParticipant&&publication\.track\?\.kind==="video"\)attachTrack\(publication\.track,participant\);updateParticipants\(\);\}/, "local camera preview may attach, but local microphone audio must never be played back");
assert.match(html, /await participant\.setMicrophoneEnabled\(requested\)/, "microphone publishing flow must remain unchanged");
assert.match(html, /livekitRoom\.on\(RoomEvent\.TrackSubscribed/, "remote media receive path must remain present");

console.log("Local audio loopback guard and remote media path checks passed.");
