import {
  createTeamsLaunchHandler,
  evaluateTeamsLaunchAccess,
  type TeamsLaunchDependencies,
  type TeamsLaunchPrincipal,
  type TeamsScheduledOccurrence,
} from "../classroom/teams/launch-authorization.ts";

const now = new Date("2026-12-12T10:15:00.000Z");
const principal: TeamsLaunchPrincipal = {
  authUserId: "auth-student-1",
  schoolId: "school-frah001",
  role: "student",
  activeSchoolMembership: true,
};
const occurrence: TeamsScheduledOccurrence = {
  schoolId: "school-frah001",
  classId: "class-7-1",
  scheduleEntryId: "schedule-7-1-period-1",
  teacherId: "teacher-1",
  classCode: "7/1",
  status: "active",
  startAt: "2026-12-12T10:00:00.000Z",
  endAt: "2026-12-12T10:50:00.000Z",
};
const studentLink = {
  schoolId: "school-frah001",
  authUserId: "auth-student-1",
  classId: "class-7-1",
  active: true,
  verified: true,
};
const teacherPrincipal: TeamsLaunchPrincipal = {
  authUserId: "auth-teacher-1",
  schoolId: "school-frah001",
  role: "teacher",
  activeSchoolMembership: true,
};
const teacherLink = {
  schoolId: "school-frah001",
  authUserId: "auth-teacher-1",
  teacherId: "teacher-1",
  active: true,
};
const meeting = {
  schoolId: "school-frah001",
  classId: "class-7-1",
  scheduleEntryId: "schedule-7-1-period-1",
  meetingId: "teams-meeting-opaque-id",
  joinUrl: "https://teams.microsoft.com/l/meetup-join/example",
  active: true,
};

Deno.test("verified student can receive only the server-mapped class meeting URL", () => {
  const result = evaluateTeamsLaunchAccess({
    principal, occurrence, studentLink, meeting, now,
  });
  if (!result.allowed || result.access !== "student" || result.joinUrl !== meeting.joinUrl) {
    throw new Error("Expected authorized student launch");
  }
});

Deno.test("student cannot enter another class even when the browser asks for its schedule ID", () => {
  const result = evaluateTeamsLaunchAccess({
    principal,
    occurrence: { ...occurrence, classId: "class-7-2" },
    studentLink,
    meeting: { ...meeting, classId: "class-7-2" },
    now,
  });
  if (result.allowed || result.code !== "student_roster_mismatch") {
    throw new Error("Cross-class student launch must be denied");
  }
});

Deno.test("unverified, inactive, or cross-school roster links fail closed", () => {
  for (const invalid of [
    { ...studentLink, verified: false },
    { ...studentLink, active: false },
    { ...studentLink, schoolId: "other-school" },
    { ...studentLink, authUserId: "another-user" },
  ]) {
    const result = evaluateTeamsLaunchAccess({ principal, occurrence, studentLink: invalid, meeting, now });
    if (result.allowed || result.code !== "student_roster_mismatch") {
      throw new Error("Unverified or mismatched student roster links must be denied");
    }
  }
});

Deno.test("teacher can enter only the class assigned to the verified teacher record", () => {
  const allowed = evaluateTeamsLaunchAccess({
    principal: teacherPrincipal, occurrence, teacherLink, meeting, now,
  });
  if (!allowed.allowed || allowed.access !== "teacher") throw new Error("Assigned teacher should be allowed");

  const denied = evaluateTeamsLaunchAccess({
    principal: teacherPrincipal,
    occurrence: { ...occurrence, teacherId: "another-teacher" },
    teacherLink,
    meeting,
    now,
  });
  if (denied.allowed || denied.code !== "teacher_assignment_mismatch") {
    throw new Error("Teacher must not enter another teacher's class");
  }
});

Deno.test("manager receives school-scoped oversight only and never a join URL", () => {
  const manager = { ...principal, role: "manager" as const };
  const allowed = evaluateTeamsLaunchAccess({ principal: manager, occurrence, now });
  if (!allowed.allowed || allowed.access !== "manager_scope" || allowed.joinUrl !== null) {
    throw new Error("Manager access must be oversight-only");
  }
  const crossSchool = evaluateTeamsLaunchAccess({
    principal: manager, occurrence: { ...occurrence, schoolId: "other-school" }, now,
  });
  if (crossSchool.allowed || crossSchool.code !== "cross_school_access_denied") {
    throw new Error("Manager oversight must remain school-scoped");
  }
});

Deno.test("wrong meeting mapping, non-Teams URL, and inactive meeting are rejected", () => {
  for (const invalidMeeting of [
    { ...meeting, classId: "class-7-2" },
    { ...meeting, scheduleEntryId: "another-schedule" },
    { ...meeting, joinUrl: "https://example.com/fake" },
    { ...meeting, joinUrl: "http://teams.microsoft.com/fake" },
    { ...meeting, active: false },
  ]) {
    const result = evaluateTeamsLaunchAccess({
      principal, occurrence, studentLink, meeting: invalidMeeting, now,
    });
    if (result.allowed || result.code !== "teams_meeting_mapping_unavailable") {
      throw new Error("Only the exact active Teams meeting mapping may be returned");
    }
  }
});

Deno.test("session time window and cancelled sessions are enforced", () => {
  const tooEarly = evaluateTeamsLaunchAccess({
    principal, occurrence, studentLink, meeting,
    now: new Date("2026-12-12T09:57:59.000Z"),
  });
  const tooLate = evaluateTeamsLaunchAccess({
    principal, occurrence, studentLink, meeting,
    now: new Date("2026-12-12T10:50:00.000Z"),
  });
  const cancelled = evaluateTeamsLaunchAccess({
    principal, occurrence: { ...occurrence, status: "cancelled" }, studentLink, meeting, now,
  });
  if (tooEarly.allowed || tooLate.allowed || cancelled.allowed) {
    throw new Error("Out-of-window or cancelled sessions must be denied");
  }
});

function dependencies(overrides: Partial<TeamsLaunchDependencies> = {}): TeamsLaunchDependencies {
  return {
    authenticate: async () => principal,
    loadOccurrence: async () => occurrence,
    loadStudentRosterLink: async () => studentLink,
    loadTeacherLink: async () => teacherLink,
    loadMeetingMapping: async () => meeting,
    now: () => now,
    ...overrides,
  };
}

Deno.test("HTTP handler rejects forged school/class/role/meeting fields from the browser", async () => {
  const handler = createTeamsLaunchHandler(dependencies());
  const response = await handler(new Request("https://frahoosh.test/teams-launch", {
    method: "POST",
    headers: { authorization: "Bearer valid-test-token", "content-type": "application/json" },
    body: JSON.stringify({
      schedule_entry_id: occurrence.scheduleEntryId,
      school_id: "other-school",
      class_id: "class-7-2",
      role: "manager",
      meeting_id: "attacker-selected-meeting",
      join_url: "https://example.com",
    }),
  }));
  if (response.status !== 400) throw new Error("Forged authorization fields must be rejected");
});

Deno.test("HTTP handler derives school and meeting from authenticated server records", async () => {
  const seen: string[] = [];
  const handler = createTeamsLaunchHandler(dependencies({
    authenticate: async (token) => {
      if (token !== "valid-test-token") throw new Error("Token must be passed only to auth verifier");
      return principal;
    },
    loadOccurrence: async (schoolId, scheduleId) => {
      seen.push(schoolId, scheduleId);
      return occurrence;
    },
    loadMeetingMapping: async (schoolId, classId, scheduleId) => {
      seen.push(schoolId, classId, scheduleId);
      return meeting;
    },
  }));
  const response = await handler(new Request("https://frahoosh.test/teams-launch", {
    method: "POST",
    headers: { authorization: "Bearer valid-test-token", "content-type": "application/json" },
    body: JSON.stringify({ schedule_entry_id: occurrence.scheduleEntryId }),
  }));
  const result = await response.json();
  if (response.status !== 200 || result.join_url !== meeting.joinUrl ||
      seen[0] !== principal.schoolId || seen[1] !== occurrence.scheduleEntryId ||
      seen[2] !== principal.schoolId || seen[3] !== occurrence.classId) {
    throw new Error("Handler must use authenticated school and server-resolved class/meeting IDs");
  }
});

Deno.test("HTTP handler does not query meeting mapping for manager oversight", async () => {
  const manager = { ...principal, role: "manager" as const };
  let meetingLookupCalled = false;
  const handler = createTeamsLaunchHandler(dependencies({
    authenticate: async () => manager,
    loadMeetingMapping: async () => {
      meetingLookupCalled = true;
      return meeting;
    },
  }));
  const response = await handler(new Request("https://frahoosh.test/teams-launch", {
    method: "POST",
    headers: { authorization: "Bearer valid-test-token", "content-type": "application/json" },
    body: JSON.stringify({ schedule_entry_id: occurrence.scheduleEntryId }),
  }));
  const result = await response.json();
  if (response.status !== 200 || result.join_url !== undefined || meetingLookupCalled) {
    throw new Error("Manager oversight must not expose or resolve a join URL");
  }
});
