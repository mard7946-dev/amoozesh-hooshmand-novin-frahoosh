import test from "node:test";
import assert from "node:assert/strict";
import { resolveAuthorizedAttendanceScope } from "../../supabase/functions/_shared/classroom-attendance-scope.mjs";

const schoolId = "11111111-2222-4333-8444-555555555555";
function authorization({ roomId = 101, scheduleEntryId = 9001, className = "9/1" } = {}) {
  return {
    ok: true,
    profile: { tenant_school_id: schoolId, class_name: "7/4" },
    room: { id: roomId, schedule_entry_id: scheduleEntryId, class_name: className },
  };
}

test("attendance rows receive the group from the authorized class for all three groups", () => {
  for (const [className, expected] of [["9/1", "group-1"], ["9/3", "group-2"], ["7/1", "group-3"]]) {
    const scope = resolveAuthorizedAttendanceScope({
      authorization: authorization({ className }),
      requestedRoomId: 101,
      requestedScheduleEntryId: 9001,
    });
    assert.equal(scope.className, className);
    assert.equal(scope.groupId, expected);
    assert.equal(scope.schoolId, schoolId);
  }
});

test("browser-supplied class or group labels cannot override the authorized roster class", () => {
  const scope = resolveAuthorizedAttendanceScope({
    authorization: authorization({ className: "9/1" }),
    requestedRoomId: 101,
    requestedScheduleEntryId: 9001,
    requestedClassName: "7/4",
    requestedGroupId: "group-3",
  });
  assert.equal(scope.className, "9/1");
  assert.equal(scope.groupId, "group-1");
});

test("tampered room and schedule identifiers fail closed", () => {
  const auth = authorization();
  assert.throws(() => resolveAuthorizedAttendanceScope({
    authorization: auth, requestedRoomId: 202, requestedScheduleEntryId: 9001,
  }), /does not match/);
  assert.throws(() => resolveAuthorizedAttendanceScope({
    authorization: auth, requestedRoomId: 101, requestedScheduleEntryId: 9002,
  }), /does not match/);
});

test("unknown class names are stored as unmapped, never as an official group", () => {
  const scope = resolveAuthorizedAttendanceScope({
    authorization: authorization({ className: "جلسه مهمان" }),
    requestedRoomId: 101,
    requestedScheduleEntryId: 9001,
  });
  assert.equal(scope.groupId, "unmapped");
});

test("missing authorized class never falls back to a potentially stale profile class", () => {
  const auth = authorization({ className: "" });
  const scope = resolveAuthorizedAttendanceScope({
    authorization: auth,
    requestedRoomId: 101,
    requestedScheduleEntryId: 9001,
  });
  assert.equal(scope.className, "");
  assert.equal(scope.groupId, "unmapped");
});
