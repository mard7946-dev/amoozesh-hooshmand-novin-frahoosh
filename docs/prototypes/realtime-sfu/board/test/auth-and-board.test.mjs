import test from "node:test";
import assert from "node:assert/strict";
import {
  canPerformMutation,
  MAX_MESSAGES_PER_WINDOW,
  isValidRoomId,
  validateBoardItem,
  validateBoardState,
  verifyRoomToken,
  sanitizeChatText,
  default as worker,
} from "../src/index.mjs";

const secret = "local-test-secret-at-least-thirty-two-bytes";
const env = { ROOM_TOKEN_SECRET: secret, JWT_ISSUER: "frahoosh-classroom", JWT_AUDIENCE: "frahoosh-board" };
const room = "room_12345678901234567890";
const now = 1_800_000_000_000;

function base64url(value) {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function makeToken(overrides = {}, signingSecret = secret) {
  const nowSeconds = Math.floor(now / 1000);
  const header = base64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64url(JSON.stringify({
    iss: "frahoosh-classroom",
    aud: "frahoosh-board",
    sub: "teacher-001",
    room,
    role: "teacher",
    iat: nowSeconds,
    exp: nowSeconds + 300,
    jti: "test-token-id-0001",
    ...overrides,
  }));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(header + "." + payload));
  let binary = "";
  for (const byte of new Uint8Array(signature)) binary += String.fromCharCode(byte);
  const sig = btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
  return header + "." + payload + "." + sig;
}

test("accepts a short-lived signed teacher room token", async () => {
  const token = await makeToken();
  const claims = await verifyRoomToken(token, env, now);
  assert.equal(claims.userId, "teacher-001");
  assert.equal(claims.roomId, room);
  assert.equal(claims.role, "teacher");
});

test("rejects a token with a modified signature", async () => {
  const token = await makeToken();
  const tampered = token.slice(0, -1) + (token.endsWith("a") ? "b" : "a");
  await assert.rejects(() => verifyRoomToken(tampered, env, now), /signature/i);
});

test("rejects expired and overlong tokens", async () => {
  const expired = await makeToken({ exp: Math.floor(now / 1000) - 1 });
  await assert.rejects(() => verifyRoomToken(expired, env, now), /expired/i);
  const long = await makeToken({ exp: Math.floor(now / 1000) + 3600 });
  await assert.rejects(() => verifyRoomToken(long, env, now), /lifetime/i);
});

test("rejects wrong audience, invalid room IDs and unsupported roles", async () => {
  await assert.rejects(() => makeToken({ aud: "other-app" }).then((t) => verifyRoomToken(t, env, now)), /issuer or audience/i);
  await assert.rejects(() => makeToken({ room: "class-7-1" }).then((t) => verifyRoomToken(t, env, now)), /room identifier/i);
  await assert.rejects(() => makeToken({ role: "parent" }).then((t) => verifyRoomToken(t, env, now)), /role/i);
});

test("manager tokens are accepted and receive board write authority", async () => {
  const token = await makeToken({ role: "manager", sub: "manager-001" });
  const claims = await verifyRoomToken(token, env, now);
  assert.equal(claims.role, "manager");
  assert.equal(canPerformMutation({ role: claims.role, canWrite: true }, "board.item.add"), true);
  assert.equal(canPerformMutation({ role: claims.role, canWrite: true }, "board.page.clear"), true);
});

test("guest room tokens are accepted for read-only whiteboard access", async () => {
  const token = await makeToken({ role: "guest", sub: "guest-session-001" });
  const claims = await verifyRoomToken(token, env, now);
  assert.equal(claims.role, "guest");
  assert.equal(canPerformMutation({ role: claims.role, canWrite: false }, "board.item.add"), false);
  assert.equal(canPerformMutation({ role: claims.role, canWrite: true }, "board.item.add"), false);
  assert.equal(canPerformMutation({ role: claims.role, canWrite: true }, "board.page.clear"), false);
  assert.equal(canPerformMutation({ role: claims.role, canWrite: true }, "permission.set"), false);
});

test("student tokens cannot self-grant write permission", async () => {
  const token = await makeToken({ role: "student", sub: "student-001", can_write: true });
  const claims = await verifyRoomToken(token, env, now);
  assert.equal(claims.role, "student");
  assert.equal("canWrite" in claims, false);
  assert.equal(canPerformMutation({ role: "student", canWrite: false }, "board.item.add"), false);
  assert.equal(canPerformMutation({ role: "student", canWrite: true }, "board.item.add"), true);
  assert.equal(canPerformMutation({ role: "student", canWrite: true }, "board.page.clear"), false);
  assert.equal(canPerformMutation({ role: "student", canWrite: true }, "permission.set"), false);
});

test("only teachers can perform destructive board and permission actions", () => {
  const teacher = { role: "teacher", canWrite: true };
  const manager = { role: "manager", canWrite: true };
  const student = { role: "student", canWrite: true };
  for (const action of ["board.page.add", "board.page.select", "board.page.clear", "board.state.replace", "permission.set"]) {
    assert.equal(canPerformMutation(teacher, action), true);
    assert.equal(canPerformMutation(manager, action), true);
    assert.equal(canPerformMutation(student, action), false);
  }
});


test("ticket endpoint authorizes manager access to an ad hoc meeting through the realtime token function", async () => {
  const originalFetch = globalThis.fetch;
  let selectedRoom = "";
  let ticketClaims = null;
  const meetingId = "123e4567-e89b-12d3-a456-426614174000";
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://frahoosh.example/functions/v1/classroom-realtime-token");
    assert.equal(options.headers.Authorization, "Bearer manager-session");
    assert.deepEqual(JSON.parse(options.body), {
      meeting_id: meetingId, join_code: "secure-join-code", active_role: "manager",
    });
    return Response.json({
      ok: true,
      profile: { user_id: "auth-manager-01", tenant_school_id: "school-a", display_name: "مدیر مدرسه", role: "manager" },
      room: { id: meetingId, cloudflare_meeting_id: "frahoosh-123456789012345678901234" },
    });
  };
  const envWithRoom = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(roomId) {
        selectedRoom = roomId;
        return { async fetch(request) {
          ticketClaims = await request.json();
          return Response.json({ ticket: "one-time-ticket", roomId });
        } };
      },
    },
  };
  try {
    const response = await worker.fetch(new Request("https://collab.example/api/tickets", {
      method: "POST",
      headers: {
        Authorization: "Bearer manager-session",
        Origin: "https://prototype.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ meeting_id: meetingId, join_code: "secure-join-code", active_role: "manager" }),
    }), envWithRoom);
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.match(selectedRoom, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(ticketClaims.role, "manager");
    assert.equal(ticketClaims.displayName, "مدیر مدرسه");
    assert.equal(payload.profile.role, "manager");
    assert.equal(payload.ticket, "one-time-ticket");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ticket endpoint delegates room access to Frahoosh schedule authorization", async () => {
  const originalFetch = globalThis.fetch;
  let selectedRoom = null;
  let receivedClaims = null;
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://frahoosh.example/functions/v1/classroom-authorize");
    assert.equal(options.headers.Authorization, "Bearer supabase-user-session");
    assert.equal(options.headers.apikey, "sb_publishable_test");
    assert.deepEqual(JSON.parse(options.body), {
      room_id: 42, schedule_entry_id: 99, active_role: "teacher",
    });
    return Response.json({
      ok: true,
      profile: { user_id: "auth-teacher-01", username: "teacher-01", display_name: "دبیر آزمایشی", role: "teacher", tenant_school_id: "school-test-1" },
      room: { id: 42, schedule_entry_id: 99, subject: "ریاضی", class_name: "۷/۱" },
    });
  };
  const envWithRoom = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(roomId) {
        selectedRoom = roomId;
        return {
          async fetch(request) {
            receivedClaims = await request.json();
            return Response.json({ ticket: "one-time-ticket", roomId });
          },
        };
      },
    },
  };
  try {
    const response = await worker.fetch(new Request("https://collab.example/api/tickets", {
      method: "POST",
      headers: {
        Authorization: "Bearer supabase-user-session",
        Origin: "https://prototype.example",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ room_id: 42, schedule_entry_id: 99, active_role: "teacher" }),
    }), envWithRoom);
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(selectedRoom, payload.roomId);
    assert.match(selectedRoom, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(receivedClaims.role, "teacher");
    assert.equal(receivedClaims.displayName, "دبیر آزمایشی");
    assert.equal(payload.room.schedule_entry_id, 99);
    assert.equal(payload.ticket, "one-time-ticket");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("only an authorized teacher can upload a bounded file into the school-scoped class room", async () => {
  const originalFetch = globalThis.fetch;
  const stored = [];
  let roomKey = "";
  globalThis.fetch = async () => Response.json({
    ok: true,
    profile: { user_id: "auth-teacher-01", display_name: "دبیر ریاضی", role: "teacher", tenant_school_id: "school-a" },
    room: { id: 42, schedule_entry_id: 99 },
  });
  const envWithFiles = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_FILES: { async put(key, body, options) { stored.push({ key, body, options }); } },
    BOARD_ROOMS: {
      getByName(name) {
        roomKey = name;
        return { async fetch(request) {
          const metadata = await request.json();
          return Response.json({ ok: true, file: { ...metadata, uploaded_at: 123 } });
        } };
      },
    },
  };
  try {
    const form = new FormData();
    form.append("room_id", "42");
    form.append("schedule_entry_id", "99");
    form.append("file", new File(["lesson"], "lesson.pdf", { type: "application/pdf" }));
    const response = await worker.fetch(new Request("https://board.example/api/files/upload", {
      method: "POST",
      headers: { Authorization: "Bearer teacher-session", Origin: "https://prototype.example" },
      body: form,
    }), envWithFiles);
    const payload = await response.json();
    assert.equal(response.status, 201, JSON.stringify(payload));
    assert.equal(payload.ok, true);
    assert.equal(payload.file.file_name, "lesson.pdf");
    assert.equal(stored.length, 1);
    assert.match(stored[0].key, /^[A-Za-z0-9_-]{43}\/[A-Za-z0-9_-]{43}\/[0-9a-f-]{36}$/i);
    assert.match(roomKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal("object_key" in payload.file, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("student accounts cannot upload classroom files", async () => {
  const originalFetch = globalThis.fetch;
  let uploadAttempted = false;
  globalThis.fetch = async () => Response.json({
    ok: true,
    profile: { user_id: "auth-student-01", display_name: "دانش‌آموز", role: "student", tenant_school_id: "school-a" },
    room: { id: 42, schedule_entry_id: 99 },
  });
  const envWithFiles = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_FILES: { async put() { uploadAttempted = true; } },
    BOARD_ROOMS: { getByName() { throw new Error("Room storage must not be reached"); } },
  };
  try {
    const form = new FormData();
    form.append("room_id", "42");
    form.append("schedule_entry_id", "99");
    form.append("file", new File(["lesson"], "lesson.pdf", { type: "application/pdf" }));
    const response = await worker.fetch(new Request("https://board.example/api/files/upload", {
      method: "POST",
      headers: { Authorization: "Bearer student-session", Origin: "https://prototype.example" },
      body: form,
    }), envWithFiles);
    assert.equal(response.status, 403);
    assert.equal(uploadAttempted, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("attendance reports are available only to the teacher authorized for the exact class bell", async () => {
  const originalFetch = globalThis.fetch;
  let roomName = "";
  let requested = false;
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.active_role, "teacher");
    return Response.json({
      ok: true,
      profile: { user_id: "auth-teacher-01", role: "teacher", tenant_school_id: "school-a" },
      room: { id: 42, schedule_entry_id: 99 },
    });
  };
  const envWithAttendance = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(name) {
        roomName = name;
        return { async fetch(request) {
          requested = true;
          assert.equal(new URL(request.url).pathname, "/attendance");
          return Response.json({ attendance: [{ display_name: "دانش‌آموز آزمایشی", status: "active" }] });
        } };
      },
    },
  };
  try {
    const response = await worker.fetch(new Request("https://board.example/api/attendance", {
      method: "POST",
      headers: { Authorization: "Bearer teacher-session", Origin: "https://prototype.example", "Content-Type": "application/json" },
      body: JSON.stringify({ room_id: 42, schedule_entry_id: 99 }),
    }), envWithAttendance);
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.equal(payload.attendance[0].display_name, "دانش‌آموز آزمایشی");
    assert.equal(requested, true);
    assert.match(roomName, /^[A-Za-z0-9_-]{43}$/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ticket endpoint rejects a schedule mismatch returned by the authorizer", async () => {
  const originalFetch = globalThis.fetch;
  let roomRequested = false;
  globalThis.fetch = async () => Response.json({
    ok: true,
    profile: { role: "teacher" },
    room: { id: 42, schedule_entry_id: 100 },
  });
  const envWithRoom = {
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: { getByName() { roomRequested = true; throw new Error("must not create a room"); } },
  };
  try {
    const response = await worker.fetch(new Request("https://collab.example/api/tickets", {
      method: "POST",
      headers: { Authorization: "Bearer user-session", "Content-Type": "application/json" },
      body: JSON.stringify({ room_id: 42, schedule_entry_id: 99 }),
    }), envWithRoom);
    assert.equal(response.status, 403);
    assert.equal(roomRequested, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ticket endpoint rejects roles other than teacher and student", async () => {
  const originalFetch = globalThis.fetch;
  let roomRequested = false;
  globalThis.fetch = async () => Response.json({
    ok: true,
    profile: { role: "manager" },
    room: { id: 42, schedule_entry_id: 99 },
  });
  const envWithRoom = {
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: { getByName() { roomRequested = true; throw new Error("must not create a room"); } },
  };
  try {
    const response = await worker.fetch(new Request("https://collab.example/api/tickets", {
      method: "POST",
      headers: { Authorization: "Bearer user-session", "Content-Type": "application/json" },
      body: JSON.stringify({ room_id: 42, schedule_entry_id: 99 }),
    }), envWithRoom);
    assert.equal(response.status, 403);
    assert.equal(roomRequested, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("ticket endpoint rejects origins outside the explicit allowlist", async () => {
  const response = await worker.fetch(new Request("https://collab.example/api/tickets", {
    method: "POST",
    headers: { Origin: "https://untrusted.example" },
  }), { ...env, ALLOWED_ORIGINS: "https://prototype.example" });
  assert.equal(response.status, 403);
});

test("validates room identifiers", () => {
  assert.equal(isValidRoomId(room), true);
  assert.equal(isValidRoomId("7-1"), false);
  assert.equal(isValidRoomId("../other-room-identifier"), false);
});

test("validates supported board items and rejects unsafe coordinates", () => {
  assert.equal(validateBoardItem({
    type: "path", points: [{ x: 10, y: 20 }, { x: 30, y: 40 }],
    color: "#112233", size: 4,
  }), true);
  assert.equal(validateBoardItem({
    type: "path", points: [{ x: 999999, y: 1 }],
    color: "#112233", size: 4,
  }), false);
  assert.equal(validateBoardItem({
    type: "text", x: 1, y: 2, text: "درس", fontSize: 24,
    color: "#112233", size: 4,
  }), true);
});


test("accepts a bounded image item without pen-only fields", () => {
  assert.equal(validateBoardItem({
    type: "image",
    src: "data:image/png;base64,AAAA",
    width: 320,
    height: 240,
  }), true);
  assert.equal(validateBoardItem({
    type: "image",
    src: "https://example.invalid/image.png",
    width: 320,
    height: 240,
  }), false);
});

test("validates board snapshots and page bounds", () => {
  const state = { pages: [{ items: [] }, { items: [] }], pageIndex: 1 };
  assert.equal(validateBoardState(state), true);
  assert.equal(validateBoardState({ pages: [], pageIndex: 0 }), false);
  assert.equal(validateBoardState({ pages: [{ items: [] }], pageIndex: 2 }), false);
});


test("enforces a maximum of 15 collaborative whiteboard pages", () => {
  const fifteen = { pages: Array.from({ length: 15 }, () => ({ items: [] })), pageIndex: 14 };
  const sixteen = { pages: Array.from({ length: 16 }, () => ({ items: [] })), pageIndex: 15 };
  assert.equal(validateBoardState(fifteen), true);
  assert.equal(validateBoardState(sixteen), false);
});

test("chat messages are trimmed, bounded, and stripped of control characters", () => {
  assert.equal(sanitizeChatText("  سلام\u0000 کلاس  "), "سلام کلاس");
  assert.equal(sanitizeChatText("x".repeat(2200)).length, 2000);
  assert.equal(sanitizeChatText("  "), "");
  assert.equal(sanitizeChatText(null), "");
});


test("identical class and schedule IDs are isolated between school tenants", async () => {
  const originalFetch = globalThis.fetch;
  const roomNames = [];
  let school = "school-a";
  globalThis.fetch = async () => Response.json({
    ok: true,
    profile: { user_id: "auth-teacher", username: "teacher", display_name: "دبیر", role: "teacher", tenant_school_id: school },
    room: { id: 42, schedule_entry_id: 99 },
  });
  const envWithRooms = {
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(roomId) {
        roomNames.push(roomId);
        return { async fetch() { return Response.json({ ticket: "one-time", roomId }); } };
      },
    },
  };
  const makeRequest = () => new Request("https://board.example/api/tickets", {
    method: "POST",
    headers: { Authorization: "Bearer user-session", "Content-Type": "application/json" },
    body: JSON.stringify({ room_id: 42, schedule_entry_id: 99, active_role: "teacher" }),
  });
  try {
    const first = await worker.fetch(makeRequest(), envWithRooms);
    assert.equal(first.status, 200);
    school = "school-b";
    const second = await worker.fetch(makeRequest(), envWithRooms);
    assert.equal(second.status, 200);
    assert.equal(roomNames.length, 2);
    assert.notEqual(roomNames[0], roomNames[1]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});



test("different classes and schedule bells within one school receive separate board rooms", async () => {
  const originalFetch = globalThis.fetch;
  let classId = 42;
  let scheduleId = 99;
  const roomNames = [];
  globalThis.fetch = async (_url, options) => {
    const requested = JSON.parse(options.body);
    assert.equal(requested.room_id, classId);
    assert.equal(requested.schedule_entry_id, scheduleId);
    return Response.json({
      ok: true,
      profile: { user_id: "auth-teacher", role: "teacher", tenant_school_id: "school-a" },
      room: { id: classId, schedule_entry_id: scheduleId, class_name: classId === 42 ? "9/1" : classId === 43 ? "9/3" : "7/1" },
    });
  };
  const envWithRooms = {
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(roomId) {
        roomNames.push(roomId);
        return { async fetch() { return Response.json({ ticket: "one-time", roomId }); } };
      },
    },
  };
  const makeRequest = () => new Request("https://board.example/api/tickets", {
    method: "POST",
    headers: { Authorization: "Bearer user-session", "Content-Type": "application/json" },
    body: JSON.stringify({ room_id: classId, schedule_entry_id: scheduleId, active_role: "teacher" }),
  });
  try {
    for (const [nextClass, nextSchedule] of [[42, 99], [43, 100], [44, 101]]) {
      classId = nextClass;
      scheduleId = nextSchedule;
      const response = await worker.fetch(makeRequest(), envWithRooms);
      assert.equal(response.status, 200);
    }
    assert.equal(roomNames.length, 3);
    assert.equal(new Set(roomNames).size, 3, "different scheduled classes in the same school must never share a Durable Object room");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("shared-file listing and download stay inside the currently authorized class room", async () => {
  const originalFetch = globalThis.fetch;
  const fileId = "123e4567-e89b-12d3-a456-426614174000";
  const classRooms = [];
  const filesByRoom = new Map();
  const schoolId = "school-a";
  let storageReads = 0;
  globalThis.fetch = async (_url, options) => {
    const requested = JSON.parse(options.body);
    return Response.json({
      ok: true,
      profile: { user_id: "auth-teacher", role: "teacher", tenant_school_id: schoolId },
      room: { id: Number(requested.room_id), schedule_entry_id: Number(requested.schedule_entry_id) },
    });
  };
  const envWithFiles = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(roomId) {
        classRooms.push(roomId);
        return {
          async fetch(request) {
            const path = new URL(request.url).pathname;
            if (path === "/files" && request.method === "GET") {
              return Response.json({ files: filesByRoom.has(roomId) ? [{ file_id: fileId, file_name: "group-one.pdf" }] : [] });
            }
            if (path === "/files/" + fileId && request.method === "GET") {
              const file = filesByRoom.get(roomId);
              return file ? Response.json({ file }) : Response.json({ error: "File not found" }, { status: 404 });
            }
            return Response.json({ error: "Not found" }, { status: 404 });
          },
        };
      },
    },
    BOARD_FILES: {
      async get(objectKey) {
        storageReads += 1;
        return objectKey ? { body: new Response("private lesson file").body } : null;
      },
    },
  };
  const listRequest = (roomId, scheduleEntryId) => new Request("https://board.example/api/files/list", {
    method: "POST",
    headers: { Authorization: "Bearer teacher-session", Origin: "https://prototype.example", "Content-Type": "application/json" },
    body: JSON.stringify({ room_id: roomId, schedule_entry_id: scheduleEntryId, active_role: "teacher" }),
  });
  const downloadRequest = (roomId, scheduleEntryId) => new Request(
    "https://board.example/api/files/" + fileId + "?room_id=" + roomId + "&schedule_entry_id=" + scheduleEntryId + "&active_role=teacher",
    { method: "GET", headers: { Authorization: "Bearer teacher-session", Origin: "https://prototype.example" } },
  );
  try {
    const firstList = await worker.fetch(listRequest(42, 99), envWithFiles);
    assert.equal(firstList.status, 200);
    const firstRoom = classRooms.at(-1);
    filesByRoom.set(firstRoom, {
      file_id: fileId, object_key: "school-hash/" + firstRoom + "/" + fileId,
      file_name: "group-one.pdf", content_type: "application/pdf", size_bytes: 100,
    });

    const secondList = await worker.fetch(listRequest(43, 100), envWithFiles);
    const secondPayload = await secondList.json();
    const secondRoom = classRooms.at(-1);
    assert.equal(secondList.status, 200);
    assert.notEqual(firstRoom, secondRoom);
    assert.deepEqual(secondPayload.files, [], "group two must not list group one's file metadata");

    const crossRoomDownload = await worker.fetch(downloadRequest(43, 100), envWithFiles);
    assert.equal(crossRoomDownload.status, 404, "group two must not resolve a file ID stored only in group one's Durable Object");
    assert.equal(storageReads, 0, "R2 must not be queried when the authorized room has no matching file metadata");

    const ownRoomDownload = await worker.fetch(downloadRequest(42, 99), envWithFiles);
    assert.equal(ownRoomDownload.status, 200);
    assert.equal(storageReads, 1, "only the authorized room's matching metadata may resolve an R2 object");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("guest invitation receives read-only access to the matching ad hoc board room", async () => {
  const originalFetch = globalThis.fetch;
  let selectedRoom = "";
  let receivedClaims = null;
  const meetingId = "123e4567-e89b-12d3-a456-426614174000";
  const guestSessionId = "123e4567-e89b-12d3-a456-426614174001";
  globalThis.fetch = async (url, options) => {
    assert.equal(String(url), "https://frahoosh.example/functions/v1/classroom-realtime-token");
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers.apikey, "sb_publishable_test");
    assert.deepEqual(JSON.parse(options.body), {
      guest_token: "g".repeat(43),
      guest_name: "مهمان آزمایشی",
      guest_session_id: guestSessionId,
    });
    return Response.json({
      ok: true,
      profile: { display_name: "مهمان آزمایشی", role: "guest", tenant_school_id: "school-a" },
      room: { id: meetingId, cloudflare_meeting_id: "frahoosh-123456789012345678901234" },
    });
  };
  const envWithRoom = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(roomId) {
        selectedRoom = roomId;
        return { async fetch(request) {
          receivedClaims = await request.json();
          return Response.json({ ticket: "guest-one-time-ticket", roomId });
        } };
      },
    },
  };
  try {
    const response = await worker.fetch(new Request("https://collab.example/api/tickets", {
      method: "POST",
      headers: { Origin: "https://prototype.example", "Content-Type": "application/json" },
      body: JSON.stringify({
        guest_token: "g".repeat(43), guest_name: "مهمان آزمایشی",
        guest_session_id: guestSessionId, meeting_id: meetingId,
      }),
    }), envWithRoom);
    const payload = await response.json();
    assert.equal(response.status, 200, JSON.stringify(payload));
    assert.match(selectedRoom, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(receivedClaims.role, "guest");
    assert.equal(receivedClaims.displayName, "مهمان آزمایشی");
    assert.equal(payload.profile.role, "guest");
    assert.equal(payload.ticket, "guest-one-time-ticket");
    assert.equal(canPerformMutation({ role: "guest", canWrite: false }, "board.item.add"), false);
    assert.equal(canPerformMutation({ role: "guest", canWrite: false }, "board.page.clear"), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});


test("allows sustained live whiteboard strokes without a restrictive 10-second message cap", () => {
  assert.equal(MAX_MESSAGES_PER_WINDOW, 300);
});
