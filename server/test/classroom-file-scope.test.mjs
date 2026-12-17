import test from "node:test";
import assert from "node:assert/strict";
import { resolveAuthorizedClassroomFileScope } from "../../supabase/functions/_shared/classroom-file-scope.mjs";

const schoolId = "11111111-2222-4333-8444-555555555555";

function authorization({ roomId = 101, scheduleEntryId = 9001, className = "9/1" } = {}) {
  return {
    ok: true,
    profile: { tenant_school_id: schoolId },
    room: { id: roomId, schedule_entry_id: scheduleEntryId, class_name: className },
  };
}

test("authorized classes in different groups receive distinct room-scoped file prefixes", () => {
  const first = resolveAuthorizedClassroomFileScope({
    authorization: authorization({ roomId: 101, scheduleEntryId: 9001, className: "9/1" }),
    requestedRoomId: 101,
    requestedScheduleEntryId: 9001,
  });
  const second = resolveAuthorizedClassroomFileScope({
    authorization: authorization({ roomId: 202, scheduleEntryId: 9002, className: "9/3" }),
    requestedRoomId: 202,
    requestedScheduleEntryId: 9002,
  });

  assert.equal(first.groupId, "group-1");
  assert.equal(second.groupId, "group-2");
  assert.notEqual(first.prefix, second.prefix);
  assert.equal(first.prefix, schoolId + "/group-1/101/9001");
  assert.equal(second.prefix, schoolId + "/group-2/202/9002");
});

test("tampering with the requested room or schedule cannot redirect storage scope", () => {
  const auth = authorization({ roomId: 101, scheduleEntryId: 9001, className: "9/1" });
  assert.throws(() => resolveAuthorizedClassroomFileScope({
    authorization: auth, requestedRoomId: 202, requestedScheduleEntryId: 9001,
  }), /does not match/);
  assert.throws(() => resolveAuthorizedClassroomFileScope({
    authorization: auth, requestedRoomId: 101, requestedScheduleEntryId: 9002,
  }), /does not match/);
});

test("missing, unsuccessful, or malformed authorization fails closed", () => {
  assert.throws(() => resolveAuthorizedClassroomFileScope({ authorization: null }), /successful/);
  assert.throws(() => resolveAuthorizedClassroomFileScope({
    authorization: { ...authorization(), ok: false },
    requestedRoomId: 101,
    requestedScheduleEntryId: 9001,
  }), /successful/);
  assert.throws(() => resolveAuthorizedClassroomFileScope({
    authorization: { ...authorization(), profile: { tenant_school_id: "not-a-school-id" } },
    requestedRoomId: 101,
    requestedScheduleEntryId: 9001,
  }), /does not match/);
});

test("unmapped classes remain in their exact room namespace, not an official group", () => {
  const scope = resolveAuthorizedClassroomFileScope({
    authorization: authorization({ roomId: 303, scheduleEntryId: 9003, className: "جلسه مهمان" }),
    requestedRoomId: 303,
    requestedScheduleEntryId: 9003,
  });
  assert.equal(scope.groupId, "unmapped");
  assert.equal(scope.prefix, schoolId + "/unmapped/303/9003");
});


test("group namespace is explicit even when room and schedule identifiers collide", () => {
  const first = resolveAuthorizedClassroomFileScope({
    authorization: authorization({ roomId: 404, scheduleEntryId: 9900, className: "9/1" }),
    requestedRoomId: 404,
    requestedScheduleEntryId: 9900,
  });
  const second = resolveAuthorizedClassroomFileScope({
    authorization: authorization({ roomId: 404, scheduleEntryId: 9900, className: "9/3" }),
    requestedRoomId: 404,
    requestedScheduleEntryId: 9900,
  });

  assert.notEqual(first.prefix, second.prefix);
  assert.equal(first.prefix, schoolId + "/group-1/404/9900");
  assert.equal(second.prefix, schoolId + "/group-2/404/9900");
});
