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

assert.match(page, /function appendEmptyUserRow\(target,message\)/);
assert.match(page, /appendEmptyUserRow\(rowsNode,\x27کاربری برای نمایش پیدا نشد\.\x27\)/);
assert.match(page, /appendEmptyUserRow\(rowsNode,\x27دریافت اطلاعات ناموفق بود\.\x27\)/);
assert.doesNotMatch(page, /\.append\(el\(\x27tr\x27,[^\n]*\.firstChild/, "Empty table rows must not read firstChild from Element.append() return value");
assert.match(page, /PARENT_IMPORT_BATCH_SIZE=3/);
assert.match(page, /PARENT_IMPORT_RETRY_DELAYS=\[1000,2000,4000,8000,15000,20000\]/);
assert.match(page, /attempt>=PARENT_IMPORT_RETRY_DELAYS\.length/);
assert.match(page, /AbortController/);
assert.match(page, /setTimeout\(\(\)=>controller\.abort\(\),45000\)/);
assert.match(page, /Failed to fetch|NetworkError|Load failed/);
assert.match(page, /localStorage\.setItem\(key,JSON\.stringify\(value\)\)/);
assert.match(page, /localStorage\.getItem\(key\)/);
assert.match(page, /localStorage\.removeItem\(key\)/);
assert.match(page, /parentImportFingerprint\(rows,schoolId\)/);
assert.match(page, /crypto\.subtle\.digest\("SHA-256"/);
assert.match(page, /saved\.fingerprint===fingerprint/);
assert.match(page, /saveParentImportProgress\(progressKey,\{fingerprint,schoolId,offset,totalParents/);
assert.match(page, /saveParentImportProgress\(progressKey,\{fingerprint,schoolId,offset,totalParents,updatedAt:/, "Only a fingerprint and progress metadata are persisted");
assert.match(page, /batch_size:PARENT_IMPORT_BATCH_SIZE/);
assert.match(page, /processedParents=offset/);
assert.match(page, /ذخیرهٔ پیشرفت در این مرورگر ممکن نشد/);
assert.match(page, /include_row_errors:offset===0/);
assert.match(page, /همان فایل را دوباره انتخاب کنید/);
assert.match(page, /data\.partial/);
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)];
assert.ok(scripts.length, "Expected inline page script");
for (const match of scripts) new Function(match[1]);

console.log("Resumable parent bulk-import validation passed.");

assert.match(page, /id="singleRegistration"/);
assert.match(page, /id="saveSingleStudent"/);
assert.match(page, /id="saveSingleParent"/);
assert.match(page, /action:"create_student_profile"/);
assert.match(page, /action:"import_parents",rows:\[\{parent_national_code:/);
assert.match(page, /singleParentStudentCode/);

const adminUsers = readFileSync("supabase/functions/admin-manage-users/index.ts", "utf8");
assert.match(adminUsers, /if \(action === "ensure_student_account"\)/);
assert.match(adminUsers, /\.eq\("tenant_school_id", schoolId\)\.eq\("national_code", code\)/);
assert.match(adminUsers, /حساب ورود دانش‌آموز از قبل وجود دارد؛ رمز قبلی بدون تغییر حفظ شد/);
assert.match(adminUsers, /must_change_password: false/, "New student accounts must be usable immediately without forced password rotation");
assert.match(adminUsers, /temporary_password: code/);

assert.match(adminUsers, /if \(action === "create_student_profile"\)/);
assert.match(adminUsers, /برای این کد ملی از قبل پرونده دانش‌آموز وجود دارد؛ اطلاعات قبلی تغییر نکرد/);
assert.match(page, /action:"create_student_profile"/);
assert.match(page, /action:"ensure_student_account"/);
