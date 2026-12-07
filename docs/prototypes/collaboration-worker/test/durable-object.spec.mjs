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
    expect(teacherInfo).toMatchObject({ type: "session.info", role: "teacher", canWrite: true });
    expect(teacherParticipants.type).toBe("participants.snapshot");
    expect(teacherSnapshot).toMatchObject({ type: "board.snapshot", revision: 0 });

    const studentInfo = await student.nextMessage();
    const studentParticipants = await student.nextMessage();
    const studentSnapshot = await student.nextMessage();
    expect(studentInfo).toMatchObject({ type: "session.info", role: "student", canWrite: false });
    expect(studentParticipants.type).toBe("participants.snapshot");
    expect(studentSnapshot.type).toBe("board.snapshot");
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

    student.socket.send(JSON.stringify({ type: "board.item.add", pageIndex: 0, item, opId: "student-write-2" }));
    expect(await student.nextMessage()).toMatchObject({ type: "ack", opId: "student-write-2", revision: 1 });
    expect(await teacher.nextMessage()).toMatchObject({ type: "board.item.add", revision: 1, actorId: "student-01" });

    await runInDurableObject(stub, async (_instance, state) => {
      const row = state.storage.sql.exec("SELECT revision, state_json FROM room_state WHERE id = 1").one();
      expect(row.revision).toBe(1);
      expect(JSON.parse(row.state_json).pages[0].items).toHaveLength(1);
    });

    teacher.socket.close();
    expect(await student.nextMessage()).toMatchObject({ type: "participant.left", userId: "teacher-01" });
    expect(await student.nextMessage()).toMatchObject({
      type: "permission.updated",
      userId: "student-01",
      canWrite: false,
    });
    student.socket.send(JSON.stringify({ type: "board.item.add", pageIndex: 0, item, opId: "student-write-after-teacher-left" }));
    expect(await student.nextMessage()).toMatchObject({ type: "error", code: "WRITE_FORBIDDEN" });
    student.socket.close();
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
});
