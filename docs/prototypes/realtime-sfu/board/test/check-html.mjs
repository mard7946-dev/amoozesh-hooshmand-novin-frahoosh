import fs from "node:fs";

const html = fs.readFileSync("../board.html", "utf8");
const match = html.match(/<script type="module">([\\s\\S]*?)<\\/script>/i);
if (!match) throw new Error("No module script found in the collaborative board demo");
const source = match[1].replace(/^import\\s+\\{[^}]+\\}\\s+from\\s+["'][^"']+["'];?\\s*/m, "");
new Function(source);
console.log("Validated collaborative board module script.");
