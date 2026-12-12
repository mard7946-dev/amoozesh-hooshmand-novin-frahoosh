import {
  buildTeamsMeetingProvisioningBatch,
  tehranWallTimeToIso,
  type FrahooshWeeklyScheduleRow,
  type TeamsScheduleAdapterContext,
} from "../classroom/teams/schedule-adapter.ts";
import { FRAHOOSH_CLASS_CODES } from "../classroom/teams/class-meeting-plan.ts";

const rows: FrahooshWeeklyScheduleRow[] = FRAHOOSH_CLASS_CODES.map((classCode, index) => ({
  id: `weekly-row-${index + 1}`,
  tenant_school_id: "school-uuid-frah001",
  class_name: `کلاس ${classCode}`,
  weekday: "شنبه",
  period: "۱",
  subject: "ریاضی",
  teacher_id: String(100 + index),
  start_time: "13:30",
  end_time: "14:20",
}));

const context: TeamsScheduleAdapterContext = {
  tenantSchoolId: "school-uuid-frah001",
  schoolCode: "FRAH001",
  occurrenceDate: "2026-12-12",
  period: 1,
  classCodeByName: new Map(rows.map((row, index) => [row.class_name, FRAHOOSH_CLASS_CODES[index]])),
  organizerEntraIdByTeacherId: new Map(rows.map((row) => [
    String(row.teacher_id),
    `00000000-0000-4000-8000-${String(row.teacher_id).padStart(12, "0")}`,
  ])),
};

Deno.test("maps one real-shaped timetable period to nine independent Teams provisioning requests", () => {
  const batch = buildTeamsMeetingProvisioningBatch(rows, context);
  if (batch.length !== 9) throw new Error("Expected nine provisioning requests");
  if (new Set(batch.map((item) => item.meeting.externalId)).size !== 9) {
    throw new Error("Each class occurrence must have its own external ID");
  }
  if (new Set(batch.map((item) => item.organizerEntraObjectId)).size !== 9) {
    throw new Error("Each simultaneous class must resolve to its own approved organizer");
  }
  if (batch.some((item) => item.tenantSchoolId !== context.tenantSchoolId ||
      item.schoolCode !== "FRAH001" || item.occurrenceDate !== "2026-12-12")) {
    throw new Error("School and occurrence scope must be preserved");
  }
  if (batch.some((item) => item.meeting.startDateTime !== "2026-12-12T10:00:00.000Z" ||
      item.meeting.endDateTime !== "2026-12-12T10:50:00.000Z")) {
    throw new Error("Tehran timetable times must be converted to absolute timestamps");
  }
});

Deno.test("weekly recurrence on a later date receives new external IDs", () => {
  const first = buildTeamsMeetingProvisioningBatch(rows, context);
  const second = buildTeamsMeetingProvisioningBatch(rows, {
    ...context,
    occurrenceDate: "2026-12-19",
  });
  for (const item of first) {
    const next = second.find((candidate) => candidate.classCode === item.classCode);
    if (!next || next.meeting.externalId === item.meeting.externalId) {
      throw new Error("A later weekly occurrence must not reuse the previous meeting");
    }
  }
});

Deno.test("rejects cross-school rows and rows from a different period", () => {
  for (const invalidRows of [
    rows.map((row, index) => index === 0 ? { ...row, tenant_school_id: "other-school" } : row),
    rows.map((row, index) => index === 0 ? { ...row, period: 2 } : row),
    rows.map((row, index) => index === 0 ? { ...row, weekday: "یکشنبه" } : row),
  ]) {
    let rejected = false;
    try { buildTeamsMeetingProvisioningBatch(invalidRows, context); } catch { rejected = true; }
    if (!rejected) throw new Error("Cross-school or wrong-period rows must be rejected");
  }
});

Deno.test("rejects missing organizer mapping instead of guessing from teacher name", () => {
  const noOrganizer = new Map(context.organizerEntraIdByTeacherId);
  noOrganizer.delete("100");
  let rejected = false;
  try {
    buildTeamsMeetingProvisioningBatch(rows, { ...context, organizerEntraIdByTeacherId: noOrganizer });
  } catch { rejected = true; }
  if (!rejected) throw new Error("Every class must have an approved organizer mapping");
});

Deno.test("rejects incomplete, duplicate, or unmapped timetable rows", () => {
  let incompleteRejected = false;
  try { buildTeamsMeetingProvisioningBatch(rows.slice(0, 8), context); } catch { incompleteRejected = true; }
  if (!incompleteRejected) throw new Error("Incomplete period must be rejected");

  let duplicateRejected = false;
  try {
    buildTeamsMeetingProvisioningBatch(rows.map((row, index) =>
      index === 8 ? { ...row, id: rows[0].id } : row
    ), context);
  } catch { duplicateRejected = true; }
  if (!duplicateRejected) throw new Error("Duplicate schedule IDs must be rejected");

  let unmappedRejected = false;
  try {
    buildTeamsMeetingProvisioningBatch(rows.map((row, index) =>
      index === 0 ? { ...row, class_name: "کلاس نامعلوم" } : row
    ), context);
  } catch { unmappedRejected = true; }
  if (!unmappedRejected) throw new Error("Unmapped class names must be rejected");
});

Deno.test("Tehran wall-clock conversion uses the official local clock and rejects invalid values", () => {
  if (tehranWallTimeToIso("2026-12-12", "13:30") !== "2026-12-12T10:00:00.000Z") {
    throw new Error("13:30 Tehran time should map to 10:00 UTC for this date");
  }
  let rejected = false;
  try { tehranWallTimeToIso("2026-02-30", "13:30"); } catch { rejected = true; }
  if (!rejected) throw new Error("Invalid calendar dates must be rejected");
});
