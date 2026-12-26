import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../exam-planner.html", import.meta.url), "utf8");
const helper = fs.readFileSync(new URL("../assets/zip-images.js", import.meta.url), "utf8");

assert.match(html, /id="photoVault"/, "ZIP upload belongs in the exam planner photo vault");
assert.match(html, /id="photoZip"[^>]*accept="\.zip,application\/zip,application\/x-zip-compressed"/, "ZIP picker must advertise ZIP MIME types so Android opens the document picker");
assert.match(html, /id="importZipPhotos"/, "ZIP import action must be present");
assert.match(html, /FrahooshZipImages\.extract\(archive\)/, "planner must extract selected ZIP archive");
assert.match(html, /await importPhotoFiles\(files,button\)/, "ZIP images must use the existing private photo upload pipeline");
assert.match(html, /function validIranianNationalCode\(code\)/, "photo filename national codes must pass Iranian checksum validation");
assert.match(html, /function nationalCodeFromPhotoFilename\(filename\)/, "photo filename must extract national code prefix before student name");
assert.match(html, /files\.length>300/, "photo batches must accept all 236 images in the supplied archive");
assert.match(html, /files\.length>300\)throw new Error\("این فایل ZIP شامل "[\s\S]*?حداکثر ۳۰۰ عکس ثبت می‌شود/, "ZIP upload guard must match the 300-photo batch limit");
assert.doesNotMatch(html, /files\.length>100\)throw new Error/, "ZIP upload must not retain the obsolete 100-photo limit");
assert.match(html, /digits\.padStart\(10,"0"\)/, "filename prefixes missing leading zeroes must normalize only to a valid ten-digit code");
assert.match(html, /action:"photo_upload"/, "photos must continue through the existing school-scoped API");
assert.match(html, /id="photoBulk"/, "existing direct multi-image upload must remain available");
assert.match(html, /src="assets\/zip-images\.js/, "deployed planner must load the ZIP extractor");
assert.match(helper, /MAX_ARCHIVE = 25 \* 1024 \* 1024/, "ZIP archive size guard must remain enabled");
assert.match(helper, /MAX_TOTAL = 40 \* 1024 \* 1024/, "expanded size guard must remain enabled");
assert.match(helper, /name\.split\("\/"\)\.pop\(\)/, "nested ZIP folders must map using the image basename");
assert.match(helper, /name\.includes\("\\\\"\)/, "ZIP path traversal/backslash paths must be rejected");
console.log("Exam planner ZIP photo import checks passed.");
