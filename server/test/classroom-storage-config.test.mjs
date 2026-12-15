import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const bucketMigration = readFileSync(new URL("../../supabase/migrations/20261207170000_classroom_file_sharing.sql", import.meta.url), "utf8");
const edgeFunction = readFileSync(new URL("../../supabase/functions/classroom-files/index.ts", import.meta.url), "utf8");
const scopeHelper = readFileSync(new URL("../../supabase/functions/_shared/classroom-file-scope.mjs", import.meta.url), "utf8");
const storageOperations = readFileSync(new URL("../../supabase/functions/_shared/classroom-file-storage.mjs", import.meta.url), "utf8");

test("classroom attachment bucket stays private and capped at 15 MiB", () => {
  assert.match(bucketMigration, /'classroom-board-files'\s*,\s*'classroom-board-files'\s*,\s*false\s*,\s*15728640/);
  assert.match(bucketMigration, /set public\s*=\s*false/i);
});

test("bucket MIME allowlist matches the server-side classroom file allowlist", () => {
  const sqlTypes = [...bucketMigration.matchAll(/'([^']+)'/g)].map((match) => match[1]).filter((value) => value.includes("/"));
  const tsTypes = [...edgeFunction.matchAll(/^\s*"([^"]+\/[^"]+)"\s*:/gm)].map((match) => match[1]);
  assert.deepEqual([...new Set(sqlTypes)].sort(), [...new Set(tsTypes)].sort());
  assert.match(edgeFunction, /const MAX_FILE_SIZE = 15 \* 1024 \* 1024/);
});

test("file storage is reached only after classroom authorization and trusted scope derivation", () => {
  const authIndex = edgeFunction.indexOf('/functions/v1/classroom-authorize');
  const scopeIndex = edgeFunction.indexOf('resolveAuthorizedClassroomFileScope(');
  const storageIndex = edgeFunction.indexOf('admin.storage.from(BUCKET)');
  assert.ok(authIndex >= 0 && scopeIndex > authIndex && storageIndex > scopeIndex);
  assert.match(edgeFunction, /const prefix = fileScope\.prefix/);
  assert.match(scopeHelper, /authorization\.profile\.tenant_school_id/);
  assert.match(scopeHelper, /authorization\.room\.schedule_entry_id/);
  assert.match(scopeHelper, /requestedRoomId/);
  assert.match(scopeHelper, /requestedScheduleEntryId/);
});

test("downloads use short-lived signed URLs and never public bucket URLs", () => {
  assert.match(storageOperations, /createSignedUrl\(objectPath, 900, \{ download: true \}\)/);
  assert.doesNotMatch(edgeFunction, /getPublicUrl\s*\(/);
});
