import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";

const enc = new TextEncoder();
const roomName = (prefix) => prefix + "-" + crypto.randomUUID().replace(/-/g, "");
const userRoomId = (userId) => "room_" + userId.padEnd(20, "0");

async function createTicket(stub, userId, role, tokenId = 'test-jti-' + crypto.randomUUID()) {
  const response = await stub.fetch(new Request("https://room.internal/ticket", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      userId,
      displayName: userId,
      role,
      tokenId,
      roomId: "room_" + userId.padEnd(20, "0"),
      tokenExpiresAt: Date.now() + 60_000,
    }),
  }));
  expect(response.status).toBe(200);
  return (await response.json()).ticket;
}

async function connect(stub, ticket) {
  const response = await stub.fetch(new Request("https://room.internal/ws?ticket=" + encodeURIComponent(ticket), {
    headers: { Upgrade: "websocket" },
  }));
  expect(response.status).toBe(101);
  const socket = response.webSocket;
  expect(socket).toBeTruthy();
  const queue = [];
  const waiters = [];
  socket.addEventListener("message", (event) => {
    let value;
    try { value = JSON.parse(event.data); } catch { value = event.data; }
    const waiter = waiters.shift();
    if (waiter) waiter(value);
    else queue.push(value);
  });
  socket.accept();
  return {
    socket,
    nextMessage(label = "WebSocket message") {
      if (queue.length) return Promise.resolve(queue.shift());
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Timed out waiting for " + label)), 5000);
        waiters.push((value) => { clearTimeout(timeout); resolve(value); });
      });
    },
    async nextMatching(predicate, label = "matching WebSocket message") {
      for (let index = 0; index < 30; index += 1) {
        const value = await this.nextMessage(label);
        if (predicate(value)) return value;
      }
      throw new Error("Too many unrelated messages while waiting for " + label);
    },
  };
}

describe("BoardRoom Durable Object", () => {
  it("persists room state and enforces teacher-controlled student writing", async () => {
    const roomId = roomName("permission-room");
    const id = env.BOARD_ROOMS.idFromName(roomId);
    const stub = env.BOARD_ROOMS.get(id);

    const teacherTicket = await createTicket(stub, "teacher-01", "teacher");
    const studentTicket = await createTicket(stub, "student-01", "student");
    const teacher = await connect(stub, teacherTicket);
    const student = await connect(stub, studentTicket);

    const teacherInfo = await teacher.nextMessage();
    const teacherParticipants = await teacher.nextMessage();
    const teacherSnapshot = await teacher.nextMessage();
    const teacherChatSnapshot = await teacher.nextMessage();
    expect(teacherInfo).toMatchObject({ type: "session.info", role: "teacher", canWrite: true });
    expect(teacherParticipants.type).toBe("participants.snapshot");
    expect(teacherSnapshot).toMatchObject({ type: "board.snapshot", revision: 0 });
    expect(teacherChatSnapshot).toMatchObject({ type: "chat.snapshot", messages: [] });

    const studentInfo = await student.nextMessage();
    const studentParticipants = await student.nextMessage();
    const studentSnapshot = await student.nextMessage();
    const studentChatSnapshot = await student.nextMessage();
    expect(studentInfo).toMatchObject({ type: "session.info", role: "student", canWrite: false });
    expect(studentParticipants.type).toBe("participants.snapshot");
    expect(studentSnapshot.type).toBe("board.snapshot");
    expect(studentChatSnapshot).toMatchObject({ type: "chat.snapshot", messages: [] });
    expect(await teacher.nextMessage()).toMatchObject({ type: "participant.joined", participant: { userId: "student-01" } });

    const item = {
      type: "path",
      points: [{ x: 10, y: 10 }, { x: 20, y: 20 }],
      color: "#112233",
      size: 4,
    };
    student.socket.send(JSON.stringify({ type: "board.item.add", pageIndex: 0, item, opId: "student-write-1" }));
    expect(await student.nextMessage()).toMatchObject({ type: "error", code: "WRITE_FORBIDDEN" });

    teacher.socket.send(JSON.stringify({
      type: "permission.set",
      userId: "student-01",
      canWrite: true,
      opId: "grant-student-1",
    }));
    expect(await student.nextMessage()).toMatchObject({
      type: "permission.updated",
      userId: "student-01",
      canWrite: true,
    });
    expect(await teacher.nextMessage()).toMatchObject({ type: "permission.updated", userId: "student-01", canWrite: true });
    expect(await teacher.nextMessage()).toMatchObject({ type: "ack", opId: "grant-student-1" });

    const boardOperation = { type: "board.item.add", pageIndex: 0, item, opId: "student-write-2" };
    student.socket.send(JSON.stringify(boardOperation));
    expect(await student.nextMessage()).toMatchObject({ type: "ack", opId: "student-write-2", revision: 1 });
    expect(await teacher.nextMessage()).toMatchObject({ type: "board.item.add", revision: 1, actorId: "student-01" });

    // A retry with the same operation ID must acknowledge the original write without duplicating it.
    student.socket.send(JSON.stringify(boardOperation));
    expect(await student.nextMessage()).toMatchObject({ type: "ack", opId: "student-write-2", revision: 1 });

    await runInDurableObject(stub, async (_instance, state) => {
      const row = state.storage.sql.exec("SELECT revision, state_json FROM room_state WHERE id = 1").one();
      expect(row.revision).toBe(1);
      expect(JSON.parse(row.state_json).pages[0].items).toHaveLength(1);
      const processed = state.storage.sql.exec(
        "SELECT message_type FROM processed_operations WHERE user_id = ? AND op_id = ?",
        "student-01",
        "student-write-2",
      ).one();
      expect(processed.message_type).toBe("board.item.add");
    });

    teacher.socket.close();
    expect(await student.nextMatching((message) => message.type === "participant.left" && message.userId === "teacher-01", "teacher departure")).toMatchObject({ type: "participant.left", userId: "teacher-01" });
    expect(await student.nextMatching((message) => message.type === "permission.updated" && message.userId === "student-01" && message.canWrite === false, "student write permission revoked")).toMatchObject({
      type: "permission.updated",
      userId: "student-01",
      canWrite: false,
    });
    student.socket.send(JSON.stringify({ type: "board.item.add", pageIndex: 0, item, opId: "student-write-after-teacher-left" }));
    expect(await student.nextMessage()).toMatchObject({ type: "error", code: "WRITE_FORBIDDEN" });
    student.socket.close();
  });

  it("broadcasts teacher board items to students and restores them from the next snapshot", async () => {
    const roomId = roomName("teacher-board-delivery");
    const stub = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomId));
    const teacher = await connect(stub, await createTicket(stub, "teacher-board", "teacher"));
    const student = await connect(stub, await createTicket(stub, "student-board", "student"));
    for (let i = 0; i < 4; i += 1) await teacher.nextMessage();
    for (let i = 0; i < 4; i += 1) await student.nextMessage();
    await teacher.nextMatching((message) => message.type === "participant.joined", "student join");

    const item = { type: "path", points: [{ x: 0.1, y: 0.2 }, { x: 0.7, y: 0.8 }], color: "#123456", size: 4 };
    teacher.socket.send(JSON.stringify({ type: "board.item.add", pageIndex: 0, item, opId: "teacher-board-delivery-1" }));
    expect(await student.nextMatching((message) => message.type === "board.item.add", "student board update"))
      .toMatchObject({ type: "board.item.add", pageIndex: 0, item, revision: 1 });
    expect(await teacher.nextMatching((message) => message.type === "ack", "teacher board acknowledgement"))
      .toMatchObject({ type: "ack", opId: "teacher-board-delivery-1", revision: 1 });

    const reconnectingStudent = await connect(stub, await createTicket(stub, "student-board-reconnect", "student"));
    await reconnectingStudent.nextMessage();
    await reconnectingStudent.nextMessage();
    const restored = await reconnectingStudent.nextMessage();
    expect(restored).toMatchObject({ type: "board.snapshot", revision: 1, state: { pages: [{ items: [item] }] } });
    await reconnectingStudent.nextMessage(); // chat snapshot
    teacher.socket.close();
    student.socket.close();
    reconnectingStudent.socket.close();
  });

  it("keeps multi-page board state synchronized, persisted, and teacher-controlled", async () => {
    const roomId = roomName("multi-page-board");
    const stub = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomId));
    const teacher = await connect(stub, await createTicket(stub, "teacher-pages", "teacher"));
    const student = await connect(stub, await createTicket(stub, "student-pages", "student"));
    for (let i = 0; i < 4; i += 1) await teacher.nextMessage();
    for (let i = 0; i < 4; i += 1) await student.nextMessage();
    await teacher.nextMatching((message) => message.type === "participant.joined", "student join");

    const addPage = { type: "board.page.add", opId: "page-add-1" };
    teacher.socket.send(JSON.stringify(addPage));
    expect(await student.nextMatching((message) => message.type === "board.page.add", "new page broadcast"))
      .toMatchObject({ type: "board.page.add", revision: 1, state: { pageIndex: 1, pages: [{ items: [] }, { items: [] }] } });
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === addPage.opId, "page add acknowledgement"))
      .toMatchObject({ type: "ack", opId: addPage.opId, revision: 1 });

    // Retrying the same page operation must not create another page or revision.
    teacher.socket.send(JSON.stringify(addPage));
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === addPage.opId, "duplicate page add acknowledgement"))
      .toMatchObject({ type: "ack", opId: addPage.opId, revision: 1 });

    const item = { type: "path", points: [{ x: 0.1, y: 0.2 }, { x: 0.8, y: 0.9 }], color: "#123456", size: 4 };
    teacher.socket.send(JSON.stringify({ type: "board.item.add", pageIndex: 1, item, opId: "page-item-1" }));
    expect(await student.nextMatching((message) => message.type === "board.item.add", "item on second page"))
      .toMatchObject({ type: "board.item.add", pageIndex: 1, item, revision: 2 });
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === "page-item-1", "item acknowledgement"))
      .toMatchObject({ type: "ack", revision: 2 });

    teacher.socket.send(JSON.stringify({ type: "board.page.select", pageIndex: 0, opId: "page-select-1" }));
    expect(await student.nextMatching((message) => message.type === "board.snapshot", "selected page snapshot"))
      .toMatchObject({ type: "board.snapshot", revision: 3, state: { pageIndex: 0, pages: [{ items: [] }, { items: [item] }] } });
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === "page-select-1", "page selection acknowledgement"))
      .toMatchObject({ type: "ack", revision: 3 });

    teacher.socket.send(JSON.stringify({ type: "board.page.clear", pageIndex: 1, opId: "page-clear-1" }));
    expect(await student.nextMatching((message) => message.type === "board.page.clear", "clear second page"))
      .toMatchObject({ type: "board.page.clear", pageIndex: 1, revision: 4 });
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === "page-clear-1", "page clear acknowledgement"))
      .toMatchObject({ type: "ack", revision: 4 });

    student.socket.send(JSON.stringify({ type: "board.page.add", opId: "student-page-add-1" }));
    expect(await student.nextMatching((message) => message.type === "error", "student page permission error"))
      .toMatchObject({ type: "error", code: "TEACHER_ONLY", opId: "student-page-add-1" });

    await runInDurableObject(stub, async (_instance, state) => {
      const row = state.storage.sql.exec("SELECT revision, state_json FROM room_state WHERE id = 1").one();
      expect(row.revision).toBe(4);
      expect(JSON.parse(row.state_json)).toEqual({ pageIndex: 0, pages: [{ items: [] }, { items: [] }] });
    });

    const reconnectingStudent = await connect(stub, await createTicket(stub, "student-pages-reconnect", "student"));
    await reconnectingStudent.nextMessage();
    await reconnectingStudent.nextMessage();
    expect(await reconnectingStudent.nextMessage()).toMatchObject({
      type: "board.snapshot",
      revision: 4,
      state: { pageIndex: 0, pages: [{ items: [] }, { items: [] }] },
    });
    teacher.socket.close();
    student.socket.close();
    reconnectingStudent.socket.close();
  });

  it("replays recent classroom chat to participants who join or reconnect later", async () => {
    const roomId = roomName("chat-history");
    const stub = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomId));
    const teacher = await connect(stub, await createTicket(stub, "teacher-chat", "teacher"));
    const student = await connect(stub, await createTicket(stub, "student-chat", "student"));
    for (let i = 0; i < 4; i += 1) await teacher.nextMessage();
    for (let i = 0; i < 4; i += 1) await student.nextMessage();
    await teacher.nextMatching((message) => message.type === "participant.joined", "student join");

    teacher.socket.send(JSON.stringify({ type: "chat.send", text: "سلام کلاس", opId: "chat-history-1" }));
    expect(await student.nextMatching((message) => message.type === "chat.message", "live chat message"))
      .toMatchObject({ type: "chat.message", message: { text: "سلام کلاس", displayName: "teacher-chat" } });
    expect(await teacher.nextMatching((message) => message.type === "ack", "chat acknowledgement"))
      .toMatchObject({ type: "ack", opId: "chat-history-1" });

    const lateStudent = await connect(stub, await createTicket(stub, "student-chat-late", "student"));
    await lateStudent.nextMessage();
    await lateStudent.nextMessage();
    await lateStudent.nextMessage();
    expect(await lateStudent.nextMessage()).toMatchObject({
      type: "chat.snapshot",
      messages: [expect.objectContaining({ text: "سلام کلاس", displayName: "teacher-chat", role: "teacher" })],
    });
    teacher.socket.close();
    student.socket.close();
    lateStudent.socket.close();
  });

  it("records student attendance, duration, and active/offline presence", async () => {
    const roomId = roomName("attendance-room");
    const stub = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomId));
    const teacherTicket = await createTicket(stub, "teacher-attendance", "teacher");
    const studentTicket = await createTicket(stub, "student-attendance", "student");
    const teacher = await connect(stub, teacherTicket);
    const student = await connect(stub, studentTicket);
    await teacher.nextMessage(); await teacher.nextMessage(); await teacher.nextMessage(); await teacher.nextMessage();
    await student.nextMessage(); await student.nextMessage(); await student.nextMessage(); await student.nextMessage();
    const activeSnapshot = await stub.fetch(new Request("https://room.internal/attendance"));
    const activeRows = (await activeSnapshot.json()).attendance;
    expect(activeRows).toHaveLength(1);
    expect(activeRows[0]).toMatchObject({ user_id: "student-attendance", display_name: "student-attendance", status: "active", join_count: 1 });
    student.socket.close();
    expect(await teacher.nextMatching((message) => message.type === "participant.left" && message.userId === "student-attendance", "student departure")).toMatchObject({ type: "participant.left", userId: "student-attendance" });
    const offlineSnapshot = await teacher.nextMessage();
    expect(offlineSnapshot).toMatchObject({ type: "participants.snapshot" });
    expect(offlineSnapshot.participants).toContainEqual(expect.objectContaining({
      userId: "student-attendance", role: "student", status: "offline"
    }));
    const report = await stub.fetch(new Request("https://room.internal/attendance"));
    const rows = (await report.json()).attendance;
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("offline");
    expect(rows[0].last_leave_at).toBeTruthy();
    expect(rows[0].total_duration_ms).toBeGreaterThanOrEqual(0);
    teacher.socket.close();
  });

  it("keeps room snapshots isolated and consumes connection tickets once", async () => {
    const roomA = roomName("isolated-room-a");
    const roomB = roomName("isolated-room-b");
    const stubA = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomA));
    const stubB = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomB));

    const replayId = "one-time-jti-" + crypto.randomUUID();
    const ticketA = await createTicket(stubA, "teacher-a", "teacher", replayId);
    const ticketB = await createTicket(stubB, "teacher-b", "teacher");
    const duplicateToken = await stubA.fetch(new Request("https://room.internal/ticket", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: "teacher-a",
        displayName: "teacher-a",
        role: "teacher",
        tokenId: replayId,
        roomId: userRoomId("teacher-a"),
        tokenExpiresAt: Date.now() + 60_000,
      }),
    }));
    expect(duplicateToken.status).toBe(409);
    const socket = await connect(stubA, ticketA);

    const reused = await stubA.fetch(new Request("https://room.internal/ws?ticket=" + encodeURIComponent(ticketA), {
      headers: { Upgrade: "websocket" },
    }));
    expect(reused.status).toBe(401);

    await runInDurableObject(stubA, async (_instance, state) => {
      const row = state.storage.sql.exec("SELECT revision FROM room_state WHERE id = 1").one();
      expect(row.revision).toBe(0);
    });
    await runInDurableObject(stubB, async (_instance, state) => {
      const row = state.storage.sql.exec("SELECT revision FROM room_state WHERE id = 1").one();
      expect(row.revision).toBe(0);
    });

    socket.socket.close();
    expect(ticketB).toBeTruthy();
  });

  it("delivers classroom chat exactly once when an unacknowledged send is retried", async () => {
    const roomId = roomName("chat-idempotency");
    const stub = env.BOARD_ROOMS.get(env.BOARD_ROOMS.idFromName(roomId));
    const teacher = await connect(stub, await createTicket(stub, "teacher-chat-idempotency", "teacher"));
    const student = await connect(stub, await createTicket(stub, "student-chat-idempotency", "student"));
    for (let i = 0; i < 4; i += 1) await teacher.nextMessage();
    for (let i = 0; i < 4; i += 1) await student.nextMessage();
    await teacher.nextMatching((message) => message.type === "participant.joined", "student join");

    const chat = { type: "chat.send", text: "این پیام فقط یک‌بار ثبت شود", opId: "chat-idempotency-1" };
    teacher.socket.send(JSON.stringify(chat));
    expect(await student.nextMatching((message) => message.type === "chat.message", "first chat delivery"))
      .toMatchObject({ type: "chat.message", message: { text: chat.text, displayName: "teacher-chat-idempotency" } });
    expect(await teacher.nextMatching((message) => message.type === "chat.message", "sender chat echo"))
      .toMatchObject({ type: "chat.message", message: { text: chat.text } });
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === chat.opId, "first chat acknowledgement"))
      .toMatchObject({ type: "ack", opId: chat.opId });

    // Simulate a lost ACK: retry the exact operation with the same ID.
    teacher.socket.send(JSON.stringify(chat));
    expect(await teacher.nextMatching((message) => message.type === "ack" && message.opId === chat.opId, "retry acknowledgement"))
      .toMatchObject({ type: "ack", opId: chat.opId });
    expect(await student.nextMessage()).toBeUndefined();

    const lateStudent = await connect(stub, await createTicket(stub, "student-chat-idempotency-late", "student"));
    await lateStudent.nextMessage();
    await lateStudent.nextMessage();
    await lateStudent.nextMessage();
    expect(await lateStudent.nextMessage()).toMatchObject({
      type: "chat.snapshot",
      messages: [expect.objectContaining({ text: chat.text })],
    });

    teacher.socket.close();
    student.socket.close();
    lateStudent.socket.close();
  });

});
