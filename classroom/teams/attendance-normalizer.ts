/**
 * Normalize Microsoft Graph attendance records into Frahoosh-safe rows.
 *
 * Graph contract references:
 * - https://learn.microsoft.com/en-us/graph/api/resources/attendancerecord
 * - https://learn.microsoft.com/en-us/graph/api/resources/attendanceinterval
 *
 * Identity is matched ONLY by the Graph identity.id value against a
 * server-provided, already-verified mapping. Email and display name are never
 * used to infer a student's Frahoosh identity.
 */

export type TeamsAttendanceIdentityStatus =
  | "verified_school_identity"
  | "unverified"
  | "unmatched";

export interface TeamsAttendanceIntervalInput {
  joinDateTime?: string | null;
  leaveDateTime?: string | null;
  durationInSeconds?: number;
}

export interface TeamsAttendanceRecordInput {
  emailAddress?: string | null;
  totalAttendanceInSeconds?: number;
  role?: string;
  identity?: {
    id?: string | null;
    displayName?: string | null;
    tenantId?: string | null;
  } | null;
  attendanceIntervals?: TeamsAttendanceIntervalInput[] | null;
}

export interface TeamsAttendancePayload {
  value?: TeamsAttendanceRecordInput[];
  attendanceRecords?: TeamsAttendanceRecordInput[];
}

export interface TeamsAttendanceContext {
  schoolId: string;
  classId: string;
  scheduleEventId: string;
  meetingId: string;
  reportId: string;
  /** Graph identity.id -> verified Frahoosh auth user ID. Server supplied. */
  verifiedIdentityMap: ReadonlyMap<string, string>;
}

export interface NormalizedTeamsAttendanceInterval {
  schoolId: string;
  classId: string;
  scheduleEventId: string;
  meetingId: string;
  reportId: string;
  frahooshUserId: string | null;
  teamsIdentityId: string | null;
  identityStatus: TeamsAttendanceIdentityStatus;
  role: string | null;
  totalAttendanceInSeconds: number;
  intervalIndex: number;
  joinAt: string | null;
  leaveAt: string | null;
  durationSeconds: number;
  source: "graph_attendance_report";
}

function requiredText(value: unknown, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} must be a non-empty string`);
  }
  return value.trim();
}

function nullableTimestamp(value: unknown, field: string): string | null {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) {
    throw new TypeError(`${field} must be a valid timestamp or null`);
  }
  return new Date(value).toISOString();
}

function nonNegativeSeconds(value: unknown, field: string): number {
  if (value === undefined || value === null) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0) {
    throw new TypeError(`${field} must be a non-negative integer`);
  }
  return value;
}

function readRecords(payload: TeamsAttendancePayload): TeamsAttendanceRecordInput[] {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new TypeError("Attendance payload must be an object");
  }
  const records = payload.attendanceRecords ?? payload.value;
  if (!Array.isArray(records)) {
    throw new TypeError("Attendance payload must contain attendanceRecords or value");
  }
  return records;
}

export function normalizeTeamsAttendance(
  payload: TeamsAttendancePayload,
  context: TeamsAttendanceContext,
): NormalizedTeamsAttendanceInterval[] {
  const scope = {
    schoolId: requiredText(context?.schoolId, "schoolId"),
    classId: requiredText(context?.classId, "classId"),
    scheduleEventId: requiredText(context?.scheduleEventId, "scheduleEventId"),
    meetingId: requiredText(context?.meetingId, "meetingId"),
    reportId: requiredText(context?.reportId, "reportId"),
  };
  if (!(context.verifiedIdentityMap instanceof Map)) {
    throw new TypeError("verifiedIdentityMap must be a server-provided Map");
  }

  const output: NormalizedTeamsAttendanceInterval[] = [];
  for (const [recordIndex, record] of readRecords(payload).entries()) {
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      throw new TypeError(`attendance record ${recordIndex} must be an object`);
    }

    const teamsIdentityId = typeof record.identity?.id === "string" &&
        record.identity.id.trim()
      ? record.identity.id.trim()
      : null;
    const mappedUserId = teamsIdentityId
      ? context.verifiedIdentityMap.get(teamsIdentityId) ?? null
      : null;
    const identityStatus: TeamsAttendanceIdentityStatus = mappedUserId
      ? "verified_school_identity"
      : teamsIdentityId
      ? "unmatched"
      : "unverified";

    const totalAttendanceInSeconds = nonNegativeSeconds(
      record.totalAttendanceInSeconds,
      `attendanceRecords[${recordIndex}].totalAttendanceInSeconds`,
    );
    const intervals = record.attendanceIntervals ?? [];
    if (!Array.isArray(intervals)) {
      throw new TypeError(`attendanceRecords[${recordIndex}].attendanceIntervals must be an array`);
    }
    const normalizedIntervals = intervals.length > 0 ? intervals : [{}];

    for (const [intervalIndex, interval] of normalizedIntervals.entries()) {
      if (!interval || typeof interval !== "object" || Array.isArray(interval)) {
        throw new TypeError(`attendance interval ${recordIndex}:${intervalIndex} must be an object`);
      }
      const joinAt = nullableTimestamp(interval.joinDateTime, "joinDateTime");
      const leaveAt = nullableTimestamp(interval.leaveDateTime, "leaveDateTime");
      const durationSeconds = nonNegativeSeconds(
        interval.durationInSeconds,
        "durationInSeconds",
      );
      if (joinAt && leaveAt && Date.parse(leaveAt) < Date.parse(joinAt)) {
        throw new RangeError("leaveDateTime cannot be earlier than joinDateTime");
      }

      output.push({
        ...scope,
        frahooshUserId: mappedUserId,
        teamsIdentityId,
        identityStatus,
        role: typeof record.role === "string" && record.role.trim()
          ? record.role.trim()
          : null,
        totalAttendanceInSeconds,
        intervalIndex,
        joinAt,
        leaveAt,
        durationSeconds,
        source: "graph_attendance_report",
      });
    }
  }
  return output;
}
