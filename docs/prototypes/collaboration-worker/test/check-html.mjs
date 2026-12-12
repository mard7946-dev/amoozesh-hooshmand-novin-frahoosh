import fs from "node:fs";

const html = fs.readFileSync("../jitsi-classroom-v2.html", "utf8");
let checked = 0;
for (const match of html.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/gi)) {
  if (!match[1].trim()) continue;
  new Function(match[1]);
  checked += 1;
}
if (checked < 1) throw new Error("No inline JavaScript found in the large-board prototype");
console.log("Validated " + checked + " inline script(s).");
