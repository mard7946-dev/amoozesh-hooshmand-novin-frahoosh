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


test("retries an unacknowledged board operation after a fresh snapshot using the same operation ID", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ ticket: "retry-ticket", roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
      ackTimeoutMs: 15,
    });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    const socket = FakeWebSocket.instances[0];
    const operation = { type: "board.item.add", pageIndex: 0, item: { type: "text", text: "درس", x: 1, y: 2, fontSize: 24, color: "#112233", size: 4 }, opId: "lost-ack-operation-1" };
    assert.equal(client.send(operation), true);
    assert.deepEqual(JSON.parse(socket.sent[1]), operation);
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.deepEqual(JSON.parse(socket.sent[2]), { type: "board.state.request" });
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "board.snapshot", revision: 1, state: { pages: [{ items: [] }], pageIndex: 0 } }) }));
    assert.deepEqual(JSON.parse(socket.sent[3]), operation);
    assert.equal(client.pendingOps.has(operation.opId), true);
    socket.dispatchEvent(new MessageEvent("message", { data: JSON.stringify({ type: "ack", opId: operation.opId, revision: 1 }) }));
    assert.equal(client.pendingOps.has(operation.opId), false);
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});


test("requests an authoritative snapshot after replaying queued offline operations", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ ticket: "queued-ticket", roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({ endpoint: "https://board.example", connectTimeoutMs: 100, ackTimeoutMs: 1000 });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    const firstSocket = FakeWebSocket.instances[0];
    firstSocket.close(1006);
    if (client.reconnectTimer) clearTimeout(client.reconnectTimer);
    client.reconnectTimer = null;
    const operation = { type: "board.item.add", pageIndex: 0, item: { type: "text", text: "queued", x: 1, y: 2, fontSize: 24, color: "#112233", size: 4 }, opId: "queued-operation-1" };
    assert.equal(client.send(operation), true);
    assert.equal(client.outboundQueue.length, 1);

    const resumedSocket = new FakeWebSocket("wss://board.example/api/rooms/room/ws", ["frahoosh-board-v1"]);
    resumedSocket.readyState = FakeWebSocket.OPEN;
    client.socket = resumedSocket;
    client.handleSocketMessage({ data: JSON.stringify({ type: "board.snapshot", revision: 4, state: { pages: [{ items: [] }], pageIndex: 0 } }) });

    const sent = resumedSocket.sent.map(value => JSON.parse(value));
    assert.equal(sent[0].opId, operation.opId, "queued operation must be replayed");
    assert.equal(sent.filter(message => message.opId === operation.opId).length, 1, "a queued operation must not be sent twice during the same snapshot replay");
    assert.deepEqual(sent[sent.length - 1], { type: "board.state.request" }, "sender must request the post-replay server state");
    assert.equal(client.outboundQueue.length, 0);
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("replays previously pending board operations before edits queued while offline", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ ticket: "ordered-replay-ticket", roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({ endpoint: "https://board.example", connectTimeoutMs: 100, ackTimeoutMs: 1000 });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    const firstSocket = FakeWebSocket.instances[0];
    const earlier = { type: "board.item.add", pageIndex: 0, item: { type: "text", text: "اول", x: 1, y: 2, fontSize: 24, color: "#112233", size: 4 }, opId: "before-disconnect-1" };
    const later = { type: "board.item.add", pageIndex: 0, item: { type: "text", text: "بعد", x: 3, y: 4, fontSize: 24, color: "#112233", size: 4 }, opId: "while-offline-1" };
    assert.equal(client.send(earlier), true);
    assert.equal(client.pendingOps.has(earlier.opId), true);
    firstSocket.close(1006);
    if (client.reconnectTimer) clearTimeout(client.reconnectTimer);
    client.reconnectTimer = null;
    assert.equal(client.send(later), true);
    assert.equal(client.outboundQueue.length, 1);

    const resumedSocket = new FakeWebSocket("wss://board.example/api/rooms/room/ws", ["frahoosh-board-v1"]);
    resumedSocket.readyState = FakeWebSocket.OPEN;
    client.socket = resumedSocket;
    client.handleSocketMessage({ data: JSON.stringify({ type: "board.snapshot", revision: 0, state: { pages: [{ items: [] }], pageIndex: 0 } }) });

    const replayed = resumedSocket.sent.map(value => JSON.parse(value)).filter(message => message.opId);
    assert.deepEqual(replayed.map(message => message.opId), [earlier.opId, later.opId], "replay must preserve the order of pending and offline-queued edits");
    assert.equal(replayed.length, 2, "each operation must be transmitted exactly once in this replay pass");
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});

test("does not reset reconnect backoff until the board connection stays stable", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  let ticketCount = 0;
  globalThis.fetch = async () => Response.json({
    ticket: "flap-ticket-" + (++ticketCount),
    roomId: "room_12345678901234567890",
  });
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
      reconnectBaseDelayMs: 5,
      maxReconnectAttempts: 3,
      connectionStabilityMs: 1000,
    });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    FakeWebSocket.instances[0].close(1006);
    await new Promise(resolve => setTimeout(resolve, 35));
    assert.equal(FakeWebSocket.instances.length, 2, "first reconnect should succeed");
    assert.equal(client.reconnectAttempt, 1, "short-lived reconnect must retain its backoff attempt");
    FakeWebSocket.instances[1].close(1006);
    assert.equal(client.reconnectAttempt, 2, "a second rapid disconnect must increase the backoff");
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});


test("requests an authoritative snapshot when a retried pending operation is accepted after reconnect", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({ ticket: "pending-retry-ticket", roomId: "room_12345678901234567890" });
  try {
    const client = new BoardCollaborationClient({ endpoint: "https://board.example", connectTimeoutMs: 100, ackTimeoutMs: 1000 });
    await client.connect({ accessToken: "supabase-user-session", roomId: 42, scheduleEntryId: 99, activeRole: "teacher" });
    const firstSocket = FakeWebSocket.instances[0];
    const operation = { type: "board.item.add", pageIndex: 0, item: { type: "text", text: "pending", x: 1, y: 2, fontSize: 24, color: "#112233", size: 4 }, opId: "pending-after-reconnect-1" };
    assert.equal(client.send(operation), true);
    firstSocket.close(1006);
    if (client.reconnectTimer) clearTimeout(client.reconnectTimer);
    client.reconnectTimer = null;

    const resumedSocket = new FakeWebSocket("wss://board.example/api/rooms/room/ws", ["frahoosh-board-v1"]);
    resumedSocket.readyState = FakeWebSocket.OPEN;
    client.socket = resumedSocket;
    client.handleSocketMessage({ data: JSON.stringify({ type: "board.snapshot", revision: 10, state: { pages: [{ items: [] }], pageIndex: 0 } }) });
    assert.deepEqual(JSON.parse(resumedSocket.sent[0]), operation, "unacknowledged operation must be retried after the reconnect snapshot");

    client.handleSocketMessage({ data: JSON.stringify({ type: "ack", opId: operation.opId, revision: 11 }) });
    assert.deepEqual(JSON.parse(resumedSocket.sent[1]), { type: "board.state.request" }, "newer ACK revision must trigger a post-acceptance snapshot");
    assert.equal(client.lastBoardRevision, 10);
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});


test("queues classroom chat while offline and replays it once after reconnect", async () => {
  FakeWebSocket.instances = [];
  FakeWebSocket.autoOpen = true;
  globalThis.WebSocket = FakeWebSocket;
  globalThis.fetch = async () => Response.json({
    ticket: "offline-chat-ticket",
    roomId: "room_12345678901234567890",
  });
  try {
    const client = new BoardCollaborationClient({
      endpoint: "https://board.example",
      connectTimeoutMs: 100,
      ackTimeoutMs: 1000,
      reconnectBaseDelayMs: 1000,
    });
    await client.connect({
      accessToken: "supabase-user-session",
      roomId: 42,
      scheduleEntryId: 99,
      activeRole: "teacher",
    });

    FakeWebSocket.instances[0].close(1006);
    if (client.reconnectTimer) clearTimeout(client.reconnectTimer);
    client.reconnectTimer = null;

    const chat = { type: "chat.send", text: "پیام هنگام قطعی", opId: "offline-chat-1" };
    assert.equal(client.send(chat), true);
    assert.deepEqual(client.outboundQueue, [chat]);

    const resumedSocket = new FakeWebSocket("wss://board.example/api/rooms/room/ws", ["frahoosh-board-v1"]);
    resumedSocket.readyState = FakeWebSocket.OPEN;
    client.socket = resumedSocket;
    client.handleSocketMessage({
      data: JSON.stringify({
        type: "board.snapshot",
        revision: 0,
        state: { pages: [{ items: [] }], pageIndex: 0 },
      }),
    });

    const replayed = resumedSocket.sent.map(value => JSON.parse(value)).filter(message => message.opId === chat.opId);
    assert.deepEqual(replayed, [chat], "queued chat must be replayed once with its original operation ID");
    assert.equal(client.outboundQueue.length, 0);
    assert.equal(client.pendingOps.has(chat.opId), true, "replayed chat must remain pending until its server ACK");
    client.handleSocketMessage({ data: JSON.stringify({ type: "ack", opId: chat.opId }) });
    assert.equal(client.pendingOps.has(chat.opId), false);
    client.close();
  } finally {
    globalThis.fetch = originalFetch;
    globalThis.WebSocket = originalWebSocket;
  }
});
