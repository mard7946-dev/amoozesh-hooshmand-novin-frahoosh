import test from "node:test";
import assert from "node:assert/strict";
import { BoardCollaborationClient } from "../src/client.mjs";

class FakeWebSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;

  constructor(url, protocols) {
    super();
    this.url = String(url);
    this.protocols = protocols;
    this.readyState = FakeWebSocket.CONNECTING;
    this.sent = [];
    FakeWebSocket.instances.push(this);
    if (FakeWebSocket.autoOpen) {
      queueMicrotask(() => {
        this.readyState = FakeWebSocket.OPEN;
        this.dispatchEvent(new Event("open"));
      });
    }
  }

  send(value) { this.sent.push(value); }
  close(code = 1000) {
    this.readyState = FakeWebSocket.CLOSED;
    const event = new Event("close");
    event.code = code;
    this.dispatchEvent(event);
  }
}
FakeWebSocket.instances = [];
FakeWebSocket.autoOpen = true;

const originalFetch = globalThis.fetch;
const originalWebSocket = globalThis.WebSocket;

test("connects with a one-time ticket and requests the board snapshot", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, "Bearer supabase-user-session");
    assert.deepEqual(JSON.parse(options.body), { room_id: 42, schedule_entry_id: 99, active_role: "teacher" });
    return Response.json({ ticket: "single-use-ticket", roomId: "room_12345678901234567890" });
  };
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example/",
      connectTimeoutMs: 100,
    });
    const result = await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    assert.equal(result.roomId, "room_12345678901234567890");
    assert.equal(FakeWebSocket.instances.length, 1);
    const socket = FakeWebSocket.instances[0];
    assert.equal(socket.protocols[0], "frahoosh-board-v1");
    assert.equal(new URL(socket.url).searchParams.get("ticket"), "single-use-ticket");
    assert.deepEqual(JSON.parse(socket.sent[0]), { type: "board.state.request" });
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("rejects incomplete ticket responses before opening a WebSocket", async () => {
  FakeWebSocket.instances = [];
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({ endpoint: "https://board.example" });
    await assert.rejects(() => client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" }), /پاسخ سرویس.*ناقص/);
    assert.equal(FakeWebSocket.instances.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("reports a ticket request timeout instead of waiting indefinitely", async () => {
  globalThis.fetch = (_url, options) => new Promise((_resolve, reject) => {
    options.signal.addEventListener("abort", () => {
      const error = new Error("aborted");
      error.name = "AbortError";
      reject(error);
    }, { once: true });
  });
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      requestTimeoutMs: 10,
    });
    await assert.rejects(() => client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" }), /مهلت دریافت مجوز/);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("reports a WebSocket timeout and closes the pending socket", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = false;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ ticket: "single-use-ticket", roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 10,
    });
    await assert.rejects(() => client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" }), /مهلت اتصال WebSocket/);
    assert.equal(FakeWebSocket.instances[0].readyState, FakeWebSocket.CLOSED);
    assert.equal(client.socket, null);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
    FakeWebSocket.autoOpen = true;
  }
});


test("connects invited guests to the shared board without a school login session", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, undefined);
    assert.deepEqual(JSON.parse(options.body), {
      guest_token: "g".repeat(43),
      guest_name: "مهمان آزمایشی",
      guest_session_id: "123e4567-e89b-12d3-a456-426614174001",
      meeting_id: "123e4567-e89b-12d3-a456-426614174000",
    });
    return Response.json({
      ticket: "guest-one-time-ticket",
      roomId: "guest_board_room_12345678901234567890",
      role: "guest",
    });
  };
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
    });
    const result = await client.connect({
      guestToken: "g".repeat(43),
      guestName: "مهمان آزمایشی",
      guestSessionId: "123e4567-e89b-12d3-a456-426614174001",
      meetingId: "123e4567-e89b-12d3-a456-426614174000",
    });
    assert.equal(result.role, "guest");
    assert.equal(FakeWebSocket.instances.length, 1);
    assert.deepEqual(JSON.parse(FakeWebSocket.instances[0].sent[0]), { type: "board.state.request" });
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});


test("connects an ad-hoc meeting host to the same board room as invited guests", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, "Bearer host-user-session");
    assert.deepEqual(JSON.parse(options.body), {
      meeting_id: "123e4567-e89b-12d3-a456-426614174000",
      join_code: "host-code-123",
      active_role: "manager",
    });
    return Response.json({
      ticket: "host-one-time-ticket",
      roomId: "shared_ad_hoc_board_room_123456789",
      role: "manager",
    });
  };
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
    });
    const result = await client.connect({
      accessToken: "host-user-session",
      roomId: 0,
      scheduleEntryId: 0,
      activeRole: "manager",
      meetingId: "123e4567-e89b-12d3-a456-426614174000",
      joinCode: "host-code-123",
    });
    assert.equal(result.roomId, "shared_ad_hoc_board_room_123456789");
    assert.equal(result.role, "manager");
    assert.deepEqual(JSON.parse(FakeWebSocket.instances[0].sent[0]), { type: "board.state.request" });
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("rejects ad-hoc host connection without its join code", async () => {
  FakeWebSocket.instances = [];
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => { throw new Error("fetch must not run"); };
  try {
    const client = new BoardCollaborationClient({ endpoint: "https://board.example" });
    await assert.rejects(() => client.connect({
      accessToken: "host-user-session",
      activeRole: "manager",
      meetingId: "123e4567-e89b-12d3-a456-426614174000",
    }), /اطلاعات میزبان/);
    assert.equal(FakeWebSocket.instances.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});
