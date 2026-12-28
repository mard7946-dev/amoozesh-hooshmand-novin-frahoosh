import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const users = readFileSync(new URL("../users.html", import.meta.url), "utf8");
const serviceWorker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");

const archiveStart = users.indexOf('  const archive=el("button"');
const deleteStart = users.indexOf('  const hardDelete=el("button"', archiveStart);
assert.ok(archiveStart >= 0 && deleteStart > archiveStart, "student archive action must exist before permanent delete");
const archiveBlock = users.slice(archiveStart, deleteStart);
assert.match(archiveBlock, /archive\.type\s*=\s*"button"/, "archive control must be an explicit non-submit button");
assert.doesNotMatch(archiveBlock, /confirm\s*\(/, "reversible archive/restore must not depend on a native confirmation dialog");
assert.match(archiveBlock, /await api\(\{action,student_id:String\(p\.id\)\}\)/, "archive/restore click must send the selected student ID to the API");
assert.match(archiveBlock, /await loadProfiles\(\)/, "archive/restore must refresh the visible profile list");
assert.match(serviceWorker, /frahoosh-pwa-v9/, "service-worker cache version must be bumped");
assert.match(serviceWorker, /url\.pathname === BASE \+ 'users\.html'/, "users page must always revalidate instead of using stale navigation cache");
console.log("Student archive UI and fresh-page delivery checks passed.");
