import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const users = readFileSync(new URL("../users.html", import.meta.url), "utf8");
const admin = readFileSync(new URL("../supabase/functions/admin-manage-users/index.ts", import.meta.url), "utf8");
const serviceWorker = readFileSync(new URL("../service-worker.js", import.meta.url), "utf8");

assert.ok(users.includes("ثبت علت و تاریخ خروج"), "Student dossier must expose an exit workflow");
assert.ok(users.includes('new Option("انتقال به مدرسه دیگر","transfer")') && users.includes('new Option("ترک تحصیل","dropout")'), "Both transfer and dropout reasons must be selectable");
assert.ok(users.includes("destination_school") && users.includes("exit_date") && users.includes("exit_note"), "Exit date, destination, and notes must be captured");
assert.ok(users.includes("بازگردانی به فهرست فعال"), "Archived students must have an explicit restore action");
assert.ok(admin.includes('exit_type: exitType') && admin.includes('destination_school: exitType === "transfer" ? destinationSchool : null'), "Exit metadata must be persisted with school-scoped archive action");
assert.ok(admin.includes("exit_type: null") && admin.includes("archived_at: null"), "Restore must clear exit status and return the student to active roster");
assert.match(serviceWorker, /frahoosh-pwa-v9/, "service-worker cache version must be bumped");
assert.match(serviceWorker, /url\.pathname === BASE \+ 'users\.html'/, "users page must always revalidate instead of using stale navigation cache");
console.log("Student transfer/dropout archive workflow and fresh-page delivery checks passed.");
