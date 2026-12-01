import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const backend = readFileSync("supabase/functions/admin-manage-users/index.ts", "utf8");
const page = readFileSync("users.html", "utf8");
const start = backend.indexOf('if (action === "import_parents")');
const end = backend.indexOf('if (action === "import_profiles")', start);
assert.ok(start >= 0 && end > start, "Parent import action must exist");
const importer = backend.slice(start, end);

assert.match(importer, /Math\.min\(5,\s*Math\.max\(1,/);
assert.match(importer, /selectedGroups = parentGroups\.slice\(offset, offset \+ batchSize\)/);
assert.match(importer, /selectedGroups\.flatMap\(g => g\.children\.map\(c => c\.code\)\)/);
assert.match(importer, /for \(const group of selectedGroups\)/);
assert.match(importer, /next_offset: nextOffset, done: nextOffset >= parentGroups\.length/);
assert.match(importer, /ignoreDuplicates: true/);
assert.match(importer, /account_settings INSERT trigger synchronizes school_memberships/);
assert.match(importer, /account_settings UPDATE trigger reactivates\/synchronizes school_memberships/);
assert.doesNotMatch(importer, /admin\.from\("school_memberships"\)\.(?:insert|upsert|update)/,
  "Parent membership must be synchronized only by the account_settings trigger");
assert.doesNotMatch(importer, /auth\.admin\.updateUserById/, "Existing parent passwords must not be reset by import");

assert.match(page, /while\(true\)[\s\S]*action:"import_parents",rows,offset,batch_size:5/);
assert.match(page, /for\(let attempt=0;;attempt\+\+\)/);
assert.match(page, /attempt>=2/);
assert.match(page, /Failed to fetch\|NetworkError\|Load failed/);
assert.match(page, /700\*\(attempt\+1\)/);
assert.match(page, /include_row_errors:offset===0/);
assert.match(page, /برای ادامه، همین فایل را دوباره اجرا کنید/);
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length, "Expected inline page script");
for (const match of scripts) new Function(match[1]);

console.log("Resumable parent bulk-import validation passed.");
