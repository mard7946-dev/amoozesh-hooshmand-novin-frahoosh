import test from "node:test";
import assert from "node:assert/strict";
import worker from "./src/index.mjs";

const meetingIds = {
  "9/1": "123e4567-e89b-12d3-a456-426614174001",
  "9/3": "123e4567-e89b-12d3-a456-426614174002",
  "7/1": "123e4567-e89b-12d3-a456-426614174003",
};

function roomName(index) {
  return "frahoosh-" + String(index).padStart(24, "0");
}

test("authorized rooms for all three school groups receive isolated Durable Object namespaces", async () => {
  const originalFetch = globalThis.fetch;
  const selectedRooms = [];
  const authorizations = new Map([
    [101, { class_name: "9/1", id: 101, schedule_entry_id: 9001, cloudflare_meeting_id: roomName(1) }],
    [202, { class_name: "9/3", id: 202, schedule_entry_id: 9002, cloudflare_meeting_id: roomName(2) }],
    [303, { class_name: "7/1", id: 303, schedule_entry_id: 9003, cloudflare_meeting_id: roomName(3) }],
  ]);
  globalThis.fetch = async (_url, options) => {
    const request = JSON.parse(options.body);
    const room = authorizations.get(request.room_id);
    if (!room || room.schedule_entry_id !== request.schedule_entry_id) {
      return Response.json({ ok: false, message: "forbidden" }, { status: 403 });
    }
    return Response.json({
      ok: true,
      profile: {
        user_id: "teacher-" + request.room_id,
        tenant_school_id: "school-frahoosh-1",
        display_name: "دبیر آزمایشی",
        role: "teacher",
      },
      room,
    });
  };

  const env = {
    ALLOWED_ORIGINS: "https://prototype.example",
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName(id) {
        selectedRooms.push(id);
        return {
          async fetch() {
            return Response.json({ ticket: "ticket-" + selectedRooms.length, roomId: id });
          },
        };
      },
    },
  };

  try {
    for (const [roomId, scheduleEntryId] of [[101, 9001], [202, 9002], [303, 9003]]) {
      const response = await worker.fetch(new Request("https://board.example/api/tickets", {
        method: "POST",
        headers: {
          Authorization: "Bearer verified-school-session",
          Origin: "https://prototype.example",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ room_id: roomId, schedule_entry_id: scheduleEntryId, active_role: "teacher" }),
      }), env);
      assert.equal(response.status, 200);
    }

    assert.equal(selectedRooms.length, 3);
    assert.equal(new Set(selectedRooms).size, 3, "different authorized class bells must not share a board namespace");
    assert.ok(selectedRooms.every((id) => /^[A-Za-z0-9_-]{43}$/.test(id)));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("a cross-class room or schedule substitution is denied before a Durable Object is opened", async () => {
  const originalFetch = globalThis.fetch;
  let durableObjectOpened = false;
  globalThis.fetch = async () => Response.json({
    ok: true,
    profile: { user_id: "teacher-101", tenant_school_id: "school-frahoosh-1", role: "teacher" },
    room: { id: 202, schedule_entry_id: 9002, class_name: "9/3", cloudflare_meeting_id: roomName(2) },
  });
  const env = {
    SUPABASE_URL: "https://frahoosh.example",
    SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
    BOARD_ROOMS: {
      getByName() {
        durableObjectOpened = true;
        throw new Error("must not open a room after authorization mismatch");
      },
    },
  };

  try {
    const response = await worker.fetch(new Request("https://board.example/api/tickets", {
      method: "POST",
      headers: { Authorization: "Bearer verified-school-session", "Content-Type": "application/json" },
      body: JSON.stringify({ room_id: 101, schedule_entry_id: 9001, active_role: "teacher" }),
    }), env);
    assert.equal(response.status, 403);
    assert.equal(durableObjectOpened, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
