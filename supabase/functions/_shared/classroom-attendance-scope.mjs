import { classroomStorageScopeSegment } from "./classroom-provider-routing.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function positiveSafeInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * Attendance grouping is derived only from the successful classroom-authorize
 * response. Browser-supplied class/group labels are deliberately ignored.
 * The authorized room class is authoritative; profile.class_name is not a
 * fallback because it may be stale or unrelated to the active schedule entry.
 */
export function resolveAuthorizedAttendanceScope({
  authorization,
  requestedRoomId,
  requestedScheduleEntryId,
} = {}) {
  if (!authorization || authorization.ok !== true || !authorization.profile || !authorization.room) {
    throw new Error("A successful classroom authorization is required.");
  }

  const schoolId = String(authorization.profile.tenant_school_id ?? "").trim();
  const roomId = positiveSafeInteger(authorization.room.id);
  const scheduleEntryId = positiveSafeInteger(authorization.room.schedule_entry_id);
  const requestedRoom = positiveSafeInteger(requestedRoomId);
  const requestedSchedule = positiveSafeInteger(requestedScheduleEntryId);

  if (!UUID_PATTERN.test(schoolId) || !roomId || !scheduleEntryId ||
      roomId !== requestedRoom || scheduleEntryId !== requestedSchedule) {
    throw new Error("Requested classroom does not match the authorized classroom.");
  }

  const className = String(authorization.room.class_name ?? "").trim();
  return Object.freeze({
    schoolId,
    roomId,
    scheduleEntryId,
    className,
    groupId: classroomStorageScopeSegment(className),
  });
}


/**
 * Confirms that an open attendance row belongs to the authenticated user
 * and the exact server-authorized school, room, schedule and class.
 */
export function isMatchingOpenAttendanceSession(row, expected) {
  if (!row || !expected) return false;
  return String(row.session_id ?? "") === String(expected.sessionId ?? "") &&
    String(row.auth_user_id ?? "") === String(expected.authUserId ?? "") &&
    String(row.tenant_school_id ?? "") === String(expected.schoolId ?? "") &&
    Number(row.room_id) === Number(expected.roomId) &&
    Number(row.schedule_entry_id) === Number(expected.scheduleEntryId) &&
    String(row.class_name ?? "") === String(expected.className ?? "") &&
    String(row.classroom_group_id ?? "") === String(expected.groupId ?? "") &&
    row.left_at == null;
}
