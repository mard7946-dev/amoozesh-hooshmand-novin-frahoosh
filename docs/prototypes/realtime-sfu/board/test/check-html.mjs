import fs from "node:fs";

const html = fs.readFileSync("../board.html", "utf8");
const match = html.match(/<script type="module">([\s\S]*?)<\/script>/i);
if (!match) throw new Error("No module script found in the collaborative board demo");
const source = match[1].replace(/^import[^\n]*\n/gm, "");
new Function(source);
console.log("Validated collaborative board module script.");

const classroom = fs.readFileSync("../../../../classroom.html", "utf8");
const classroomScript = classroom.match(/<script>([\s\S]*?)<\/script>/i);
if (!classroomScript) throw new Error("No inline classroom entry script found");
new Function(classroomScript[1]);
for (const required of [
  "async function authorize(roomId)",
  "authorize(room.id,room.schedule_entry_id)",
  "docs/prototypes/realtime-sfu/board.html",
  "boardUrl.searchParams.set('schedule_entry_id',String(room.schedule_entry_id))",
  "https://frahoosh-board-lab.mhmardaneh43.workers.dev",
  "const boardWindow=window.open(boardUrl.toString(),'_blank')",
  "if(boardWindow)boardWindow.opener=null",
]) {
  if (!classroom.includes(required)) throw new Error("Classroom board integration is missing: " + required);
}
console.log("Validated authorized classroom-to-board entry.");

const boardMarkup = html.slice(0, html.indexOf('<script type="module">'));
for (const required of [
  'id="bottomToolbar"', 'id="penTool"', 'id="textTool"', 'id="eraserTool"',
  'id="fontFamily"', 'id="fontSize"', 'id="attachBottom"', 'id="saveBottom"',
  'id="sidePanel"', 'id="fileInput" type="file"'
]) {
  if (!boardMarkup.includes(required)) throw new Error("Mobile whiteboard control is missing: " + required);
}
if (boardMarkup.includes('id="fileControls" hidden style="margin-top:8px"><input')) {
  throw new Error("The duplicate inline file picker panel must not occupy the board layout.");
}
console.log("Validated mobile whiteboard toolbars, text controls, and compact file picker.");

if (/@media\s*\([^)]*min-width\s*:\s*900px/i.test(boardMarkup)) {
  throw new Error("Whiteboard must keep the same compact toolbar layout on wide screens.");
}
if (/orientation\s*:\s*landscape|landscape\s*\{/i.test(boardMarkup)) {
  throw new Error("A landscape-specific whiteboard layout must not be present.");
}
console.log("Validated one consistent vertical-first toolbar layout at all viewport widths.");

for (const required of [
  'bottom:calc(68px + env(safe-area-inset-bottom) + 12px)',
  '#chatForm{display:flex;align-items:stretch',
  '#chatText{box-sizing:border-box',
  '#chatForm button{flex:0 0 72px;height:44px'
]) {
  if (!html.includes(required)) throw new Error("Compact chat panel layout rule is missing: " + required);
}
console.log("Validated chat drawer clearance above the bottom toolbar and compact message composer.");
