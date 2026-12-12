/** Server-side Teams launch policy. Never import from browser code. */
export type TeamsLaunchRole = "student" | "teacher" | "manager";
export interface TeamsLaunchPrincipal {
  authUserId: string; schoolId: string; role: TeamsLaunchRole;
  activeSchoolMembership: boolean; onlineClassEnabled?: boolean;
}
export interface TeamsScheduledOccurrence {
  schoolId: string; classId: string; scheduleEntryId: string; teacherId: string;
  classCode: string; onlineClassId: string; occurrenceDate: string;
  status: "scheduled" | "active" | "cancelled" | "ended"; startAt: string; endAt: string;
}
export interface VerifiedStudentRosterLink {
  schoolId: string; authUserId: string; classId: string; active: boolean; verified: boolean;
}
export interface VerifiedTeacherLink {
  schoolId: string; authUserId: string; teacherId: string; active: boolean;
}
export interface TeamsMeetingMapping {
  schoolId: string; classId: string; scheduleEntryId: string; onlineClassId: string;
  occurrenceDate: string; meetingId: string; joinUrl: string; active: boolean;
}
export interface TeamsLaunchDependencies {
  authenticate: (accessToken: string) => Promise<TeamsLaunchPrincipal | null>;
  loadOccurrence: (schoolId: string, scheduleEntryId: string) => Promise<TeamsScheduledOccurrence | null>;
  loadStudentRosterLink: (schoolId: string, authUserId: string) => Promise<VerifiedStudentRosterLink | null>;
  loadTeacherLink: (schoolId: string, authUserId: string) => Promise<VerifiedTeacherLink | null>;
  loadMeetingMapping: (schoolId: string, classId: string, scheduleEntryId: string,
    onlineClassId: string, occurrenceDate: string) => Promise<TeamsMeetingMapping | null>;
  now?: () => Date;
}
export type TeamsLaunchDecision =
  | { allowed: true; access: "student" | "teacher" | "manager"; joinUrl: string }
  | { allowed: false; status: 400 | 401 | 403 | 404 | 409; code: string };

const EARLY_JOIN_WINDOW_MS = 120_000;
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0;
const normalized = (v: unknown) => String(v ?? "").normalize("NFKC")
  .replace(/[\u200c\u200f\u202a-\u202e\u2060\ufeff]/g, "")
  .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/\s+/g, " ").trim().toLocaleLowerCase("fa");
const validTime = (v: string) => {
  const n = Date.parse(v); return Number.isFinite(n) ? n : Number.NaN;
};
function trustedTeamsUrl(value: string) {
  try {
    const u = new URL(value);
    return u.origin === "https://teams.microsoft.com" && !u.username && !u.password &&
      u.pathname.startsWith("/l/meetup-join/");
  } catch { return false; }
}
function validMeeting(p: TeamsLaunchPrincipal, o: TeamsScheduledOccurrence, m?: TeamsMeetingMapping | null) {
  return !!m && m.active && m.schoolId === p.schoolId &&
    normalized(m.classId) === normalized(o.classId) &&
    m.scheduleEntryId === o.scheduleEntryId && m.onlineClassId === o.onlineClassId &&
    m.occurrenceDate === o.occurrenceDate && nonEmpty(m.meetingId) &&
    trustedTeamsUrl(m.joinUrl);
}
export function evaluateTeamsLaunchAccess(input: {
  principal: TeamsLaunchPrincipal; occurrence: TeamsScheduledOccurrence;
  studentLink?: VerifiedStudentRosterLink | null; teacherLink?: VerifiedTeacherLink | null;
  meeting?: TeamsMeetingMapping | null; now: Date; requireMeeting?: boolean;
}): TeamsLaunchDecision {
  const { principal: p, occurrence: o } = input;
  if (!p.activeSchoolMembership || !nonEmpty(p.authUserId) || !nonEmpty(p.schoolId))
    return { allowed: false, status: 403, code: "inactive_school_membership" };
  if (p.schoolId !== o.schoolId)
    return { allowed: false, status: 403, code: "cross_school_access_denied" };
  if (!nonEmpty(o.classId) || !nonEmpty(o.scheduleEntryId) || !nonEmpty(o.onlineClassId) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(o.occurrenceDate))
    return { allowed: false, status: 404, code: "invalid_schedule_occurrence" };

  // Managers may test a meeting in their own school even if normal toggles,
  // timetable activation, or time-window checks are off; mapping is still exact.
  if (p.role === "manager") {
    if (input.requireMeeting === false)
      return { allowed: true, access: "manager", joinUrl: "" };
    if (!validMeeting(p, o, input.meeting))
      return { allowed: false, status: 404, code: "teams_meeting_mapping_unavailable" };
    return { allowed: true, access: "manager", joinUrl: input.meeting!.joinUrl };
  }

  if (p.onlineClassEnabled === false)
    return { allowed: false, status: 403, code: "online_class_disabled" };
  if (o.status !== "scheduled" && o.status !== "active")
    return { allowed: false, status: 409, code: "class_session_not_available" };
  const start = validTime(o.startAt), end = validTime(o.endAt), now = input.now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(now))
    return { allowed: false, status: 409, code: "invalid_session_window" };
  if (now < start - EARLY_JOIN_WINDOW_MS || now >= end)
    return { allowed: false, status: 409, code: "outside_session_window" };

  if (p.role === "student") {
    const s = input.studentLink;
    if (!s || !s.active || !s.verified || s.schoolId !== p.schoolId ||
        s.authUserId !== p.authUserId || normalized(s.classId) !== normalized(o.classId))
      return { allowed: false, status: 403, code: "student_roster_mismatch" };
  } else if (p.role === "teacher") {
    const t = input.teacherLink;
    if (!t || !t.active || t.schoolId !== p.schoolId || t.authUserId !== p.authUserId ||
        normalized(t.teacherId) !== normalized(o.teacherId))
      return { allowed: false, status: 403, code: "teacher_assignment_mismatch" };
  } else return { allowed: false, status: 403, code: "role_not_allowed" };

  if (input.requireMeeting === false)
    return { allowed: true, access: p.role, joinUrl: "" };
  if (!validMeeting(p, o, input.meeting))
    return { allowed: false, status: 404, code: "teams_meeting_mapping_unavailable" };
  return { allowed: true, access: p.role, joinUrl: input.meeting!.joinUrl };
}
const json = (body: unknown, status: number) => new Response(JSON.stringify(body), {
  status, headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
});
export function createTeamsLaunchHandler(deps: TeamsLaunchDependencies) {
  return async (req: Request): Promise<Response> => {
    if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);
    const match = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i);
    if (!match) return json({ error: "authentication_required" }, 401);
    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_request_body" }, 400);
      body = parsed as Record<string, unknown>;
    } catch { return json({ error: "invalid_request_body" }, 400); }
    const rawScheduleId = body.schedule_entry_id;
    const scheduleEntryId = typeof rawScheduleId === "number" && Number.isSafeInteger(rawScheduleId) && rawScheduleId > 0
      ? String(rawScheduleId)
      : typeof rawScheduleId === "string" && rawScheduleId.length <= 120 && /^\d+$/.test(rawScheduleId)
        ? rawScheduleId
        : "";
    if (Object.keys(body).some(k => k !== "schedule_entry_id") || !scheduleEntryId)
      return json({ error: "only_schedule_entry_id_is_accepted" }, 400);
    try {
      const p = await deps.authenticate(match[1]);
      if (!p) return json({ error: "invalid_session" }, 401);
      if (!p.activeSchoolMembership || !nonEmpty(p.schoolId) || !nonEmpty(p.authUserId))
        return json({ error: "inactive_school_membership" }, 403);
      const o = await deps.loadOccurrence(p.schoolId, scheduleEntryId);
      if (!o || o.schoolId !== p.schoolId || o.scheduleEntryId !== scheduleEntryId)
        return json({ error: "schedule_occurrence_not_found" }, 404);

      if (p.role === "manager") {
        const m = await deps.loadMeetingMapping(p.schoolId, o.classId, o.scheduleEntryId, o.onlineClassId, o.occurrenceDate);
        const decision = evaluateTeamsLaunchAccess({ principal: p, occurrence: o, meeting: m,
          now: (deps.now ?? (() => new Date()))() });
        if (!decision.allowed) return json({ error: decision.code }, decision.status);
        return json({ access: decision.access, schedule_entry_id: o.scheduleEntryId,
          class_code: o.classCode, occurrence_date: o.occurrenceDate, join_url: decision.joinUrl }, 200);
      }

      const [s,t] = await Promise.all([
        p.role === "student" ? deps.loadStudentRosterLink(p.schoolId,p.authUserId) : Promise.resolve(null),
        p.role === "teacher" ? deps.loadTeacherLink(p.schoolId,p.authUserId) : Promise.resolve(null),
      ]);
      const identity = evaluateTeamsLaunchAccess({ principal:p, occurrence:o, studentLink:s, teacherLink:t,
        now:(deps.now ?? (()=>new Date()))(), requireMeeting:false });
      if (!identity.allowed) return json({ error:identity.code },identity.status);
      const m = await deps.loadMeetingMapping(p.schoolId,o.classId,o.scheduleEntryId,o.onlineClassId,o.occurrenceDate);
      const decision = evaluateTeamsLaunchAccess({ principal:p,occurrence:o,studentLink:s,teacherLink:t,meeting:m,
        now:(deps.now ?? (()=>new Date()))() });
      if (!decision.allowed) return json({ error:decision.code },decision.status);
      return json({ access:decision.access,schedule_entry_id:o.scheduleEntryId,
        class_code:o.classCode,occurrence_date:o.occurrenceDate,join_url:decision.joinUrl },200);
    } catch { return json({ error:"launch_authorization_unavailable" },503); }
  };
}
