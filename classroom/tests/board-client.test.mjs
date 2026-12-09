import test from "node:test";
import assert from "node:assert/strict";
import { BoardCollaborationClient } from "../collaboration-worker/src/client.mjs";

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


test("tracks operation acknowledgements and clears pending timers", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ ticket: "ack-ticket", roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({ endpoint: "https://board.example", connectTimeoutMs: 100, ackTimeoutMs: 1000 });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    const socket = FakeWebSocket.instances[0];
    assert.equal(client.send({ type: "chat.send", text: "hello", opId: "operation-ack-1" }), true);
    assert.equal(client.pendingOps.has("operation-ack-1"), true);
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "ack", opId: "operation-ack-1", revision: 1 }) }));
    assert.equal(client.pendingOps.has("operation-ack-1"), false);
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("requests a fresh one-time ticket and reconnects after an unexpected socket close", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  let ticketCount = 0;
  globalThis.fetch = async () => Response.json({
    ticket: "reconnect-ticket-" + (++ticketCount),
    roomId: "room_12345678901234567890",
  });
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
      reconnectBaseDelayMs: 5,
      maxReconnectAttempts: 2,
    });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    FakeWebSocket.instances[0].close(1006);
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(ticketCount, 2, "reconnect must obtain a new one-time ticket");
    assert.equal(FakeWebSocket.instances.length, 2);
    assert.equal(FakeWebSocket.instances[1].readyState, FakeWebSocket.OPEN);
    assert.deepEqual(JSON.parse(FakeWebSocket.instances[1].sent[0]), { type: "board.state.request" });
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});


test("retries a transient initial ticket failure before reporting the board unavailable", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  let attempts = 0;
  globalThis.fetch = async () => {
    attempts += 1;
    if (attempts === 1) return Response.json({ error: "temporary service issue" }, { status: 503 });
    return Response.json({ ticket: "retry-ticket", roomId: "room_12345678901234567890" });
  };
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
      initialRetryDelayMs: 1,
      maxInitialConnectAttempts: 3,
    });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    assert.equal(attempts, 2);
    assert.equal(FakeWebSocket.instances.length, 1);
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});
