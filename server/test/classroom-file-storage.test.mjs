import test from "node:test";
import assert from "node:assert/strict";
import { resolveAuthorizedClassroomFileScope } from "../../supabase/functions/_shared/classroom-file-scope.mjs";
import {
  createScopedSignedUpload,
  uploadScopedFile,
  listScopedFiles,
} from "../../supabase/functions/_shared/classroom-file-storage.mjs";

const schoolId = "11111111-2222-4333-8444-555555555555";

function scope(className) {
  return resolveAuthorizedClassroomFileScope({
    authorization: {
      ok: true,
      profile: { tenant_school_id: schoolId },
      room: { id: 404, schedule_entry_id: 9900, class_name: className },
    },
    requestedRoomId: 404,
    requestedScheduleEntryId: 9900,
  });
}

function createMemoryStorage() {
  const objects = new Map();
  const calls = { signedUploads: [], uploads: [], lists: [], signedDownloads: [] };
  return {
    calls,
    async createSignedUploadUrl(path, options) {
      calls.signedUploads.push({ path, options });
      return { data: { path, token: "upload-token-" + path }, error: null };
    },
    async upload(path, file, options) {
      calls.uploads.push({ path, options });
      objects.set(path, {
        name: path.slice(path.lastIndexOf("/") + 1),
        id: "object-" + objects.size,
        metadata: { size: file.size, mimetype: file.type },
        created_at: "2026-12-15T00:00:00.000Z",
      });
      return { error: null };
    },
    async list(prefix, options) {
      calls.lists.push({ prefix, options });
      const children = [...objects.entries()]
        .filter(([path]) => path.startsWith(prefix + "/"))
        .map(([, object]) => object);
      return { data: children.slice(options.offset, options.offset + options.limit), error: null };
    },
    async createSignedUrl(path, expiresIn, options) {
      calls.signedDownloads.push({ path, expiresIn, options });
      return { data: { signedUrl: "https://storage.invalid/" + encodeURIComponent(path) }, error: null };
    },
  };
}

test("upload, list and signed download remain inside the server-authorized group namespace", async () => {
  const storage = createMemoryStorage();
  const groupOne = scope("9/1");
  const groupTwo = scope("9/3");
  const file = { name: "lesson.pdf", size: 1200, type: "application/pdf" };

  const prepared = await createScopedSignedUpload({
    storage, prefix: groupOne.prefix, uploadId: "11111111-1111-4111-8111-111111111111", safeName: "lesson.pdf",
  });
  assert.equal(prepared.path, schoolId + "/group-1/404/9900/11111111-1111-4111-8111-111111111111-lesson.pdf");
  assert.equal(prepared.data.token.startsWith("upload-token-"), true);

  const uploaded = await uploadScopedFile({ storage, prefix: groupOne.prefix, file, safeName: "lesson.pdf" });
  assert.match(uploaded.path, new RegExp("^" + schoolId + "/group-1/404/9900/"));
  assert.equal(storage.calls.uploads.length, 1);

  const oneFiles = await listScopedFiles({ storage, prefix: groupOne.prefix, limit: 30, offset: 0 });
  assert.equal(oneFiles.files.length, 1);
  assert.match(storage.calls.signedDownloads[0].path, new RegExp("^" + schoolId + "/group-1/404/9900/"));
  assert.equal(storage.calls.signedDownloads[0].expiresIn, 900);
  assert.equal(storage.calls.signedDownloads[0].options.download, true);

  const twoFiles = await listScopedFiles({ storage, prefix: groupTwo.prefix, limit: 30, offset: 0 });
  assert.equal(twoFiles.files.length, 0);
  assert.equal(storage.calls.lists[1].prefix, schoolId + "/group-2/404/9900");
});

test("browser-supplied path text cannot replace the authorized storage prefix", async () => {
  const storage = createMemoryStorage();
  const authorized = scope("7/1");
  const browserPath = schoolId + "/group-1/404/9900/secret.pdf";

  const result = await uploadScopedFile({
    storage,
    prefix: authorized.prefix,
    file: { size: 12, type: "application/pdf" },
    safeName: "renamed.pdf",
    objectPath: browserPath,
  });

  assert.notEqual(result.path, browserPath);
  assert.match(result.path, new RegExp("^" + schoolId + "/group-3/404/9900/"));
  assert.equal(storage.calls.uploads[0].path, result.path);
});

test("group-specific signed upload paths differ even when room and schedule IDs match", async () => {
  const storage = createMemoryStorage();
  const first = await createScopedSignedUpload({
    storage, prefix: scope("9/1").prefix, uploadId: "22222222-2222-4222-8222-222222222222", safeName: "board.png",
  });
  const second = await createScopedSignedUpload({
    storage, prefix: scope("9/3").prefix, uploadId: "22222222-2222-4222-8222-222222222222", safeName: "board.png",
  });
  assert.notEqual(first.path, second.path);
  assert.equal(storage.calls.signedUploads[0].path, first.path);
  assert.equal(storage.calls.signedUploads[1].path, second.path);
});
