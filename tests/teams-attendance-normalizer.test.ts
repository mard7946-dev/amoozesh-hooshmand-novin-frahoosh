import { normalizeTeamsAttendance } from "../classroom/teams/attendance-normalizer.ts";

const context = {
  schoolId: "FRAH001",
  classId: "class-7-1",
  scheduleEventId: "event-2026-12-12-1",
  meetingId: "teams-meeting-1",
  reportId: "attendance-report-1",
  verifiedIdentityMap: new Map([["entra-user-1", "frahoosh-user-1"]]),
};

Deno.test("normalizes Graph attendance records and preserves separate join intervals", () => {
  const rows = normalizeTeamsAttendance({
    attendanceRecords: [{
      totalAttendanceInSeconds: 700,
      role: "Attendee",
      identity: { id: "entra-user-1", displayName: "Not used for matching" },
      attendanceIntervals: [
        {
          joinDateTime: "2026-12-12T10:00:00Z",
          leaveDateTime: "2026-12-12T10:05:00Z",
          durationInSeconds: 300,
        },
        {
          joinDateTime: "2026-12-12T10:10:00Z",
          leaveDateTime: "2026-12-12T10:16:40Z",
          durationInSeconds: 400,
        },
      ],
    }],
  }, context);

  if (rows.length !== 2) throw new Error("Each attendance interval must be preserved");
  if (rows[0].frahooshUserId !== "frahoosh-user-1" ||
      rows[0].identityStatus !== "verified_school_identity") {
    throw new Error("Only the supplied verified identity mapping should match");
  }
  if (rows[1].durationSeconds !== 400 || rows[1].intervalIndex !== 1) {
    throw new Error("Second interval data was not preserved");
  }
  if (rows.some((row) => row.source !== "graph_attendance_report" ||
      row.schoolId !== "FRAH001" || row.classId !== "class-7-1")) {
    throw new Error("Every row must retain trusted school/class/session scope");
  }
});

Deno.test("does not match by display name or email and marks unknown identities unmatched", () => {
  const rows = normalizeTeamsAttendance({
    value: [
      {
        emailAddress: "student@example.test",
        role: "Attendee",
        identity: { id: "unknown-entra-id", displayName: "Student A" },
        attendanceIntervals: [{ durationInSeconds: 30 }],
      },
      {
        emailAddress: "known@example.test",
        identity: { displayName: "Student B" },
        attendanceIntervals: [{}],
      },
    ],
  }, context);

  if (rows[0].frahooshUserId !== null || rows[0].identityStatus !== "unmatched") {
    throw new Error("Unknown identity ID must remain unmatched despite email/name");
  }
  if (rows[1].frahooshUserId !== null || rows[1].identityStatus !== "unverified") {
    throw new Error("Missing identity ID must remain unverified");
  }
});

Deno.test("preserves Graph's null join/leave timestamps as incomplete evidence", () => {
  const rows = normalizeTeamsAttendance({
    value: [{
      totalAttendanceInSeconds: 0,
      identity: { id: "entra-user-1" },
      attendanceIntervals: [{
        joinDateTime: null,
        leaveDateTime: null,
        durationInSeconds: 0,
      }],
    }],
  }, context);

  if (rows.length !== 1 || rows[0].joinAt !== null || rows[0].leaveAt !== null) {
    throw new Error("Null timestamps must not be fabricated");
  }
});

Deno.test("rejects malformed timestamps, negative durations, and reversed intervals", () => {
  const invalidRecords = [
    { attendanceIntervals: [{ joinDateTime: "not-a-date" }] },
    { attendanceIntervals: [{ durationInSeconds: -1 }] },
    {
      attendanceIntervals: [{
        joinDateTime: "2026-12-12T10:10:00Z",
        leaveDateTime: "2026-12-12T10:00:00Z",
      }],
    },
  ];

  for (const record of invalidRecords) {
    let rejected = false;
    try {
      normalizeTeamsAttendance({ value: [record] }, context);
    } catch {
      rejected = true;
    }
    if (!rejected) throw new Error("Invalid attendance data must be rejected");
  }
});

Deno.test("rejects missing report records and missing scope", () => {
  let payloadRejected = false;
  try {
    normalizeTeamsAttendance({}, context);
  } catch {
    payloadRejected = true;
  }
  if (!payloadRejected) throw new Error("Missing Graph records must be rejected");

  let scopeRejected = false;
  try {
    normalizeTeamsAttendance({ value: [] }, { ...context, classId: " " });
  } catch {
    scopeRejected = true;
  }
  if (!scopeRejected) throw new Error("Missing class scope must be rejected");
});
