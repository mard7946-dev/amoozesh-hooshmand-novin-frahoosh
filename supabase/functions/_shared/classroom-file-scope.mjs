import { classroomStorageScopeSegment } from "./classroom-provider-routing.mjs";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function positiveSafeInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

/**
 * Build a storage namespace only from the successful server authorization
 * response. Request-body identifiers are used solely for an exact-match check.
 */
export function resolveAuthorizedClassroomFileScope({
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
  const groupId = classroomStorageScopeSegment(className);
  return Object.freeze({
    schoolId,
    roomId,
    scheduleEntryId,
    groupId,
    prefix: schoolId + "/" + groupId + "/" + roomId + "/" + scheduleEntryId,
  });
}
