/**
 * Teams-only classroom launch authorization.
 *
 * This is a server-side, dependency-injected contract. The caller must wire
 * authenticate() to Supabase Auth getUser(token), and all load* methods to
 * school-scoped server-side queries. Never instantiate this in browser code.
 *
 * No client-supplied school, class, teacher, meeting ID, or join URL is trusted.
 */

export type TeamsLaunchRole = "student" | "teacher" | "manager";

export interface TeamsLaunchPrincipal {
  authUserId: string;
  schoolId: string;
  role: TeamsLaunchRole;
  /** True only when the server has confirmed an active membership in schoolId. */
  activeSchoolMembership: boolean;
}

export interface TeamsScheduledOccurrence {
  schoolId: string;
  classId: string;
  scheduleEntryId: string;
  teacherId: string;
  classCode: string;
  status: "scheduled" | "active" | "cancelled" | "ended";
  startAt: string;
  endAt: string;
}

export interface VerifiedStudentRosterLink {
  schoolId: string;
  authUserId: string;
  classId: string;
  active: boolean;
  verified: boolean;
}

export interface VerifiedTeacherLink {
  schoolId: string;
  authUserId: string;
  teacherId: string;
  active: boolean;
}

export interface TeamsMeetingMapping {
  schoolId: string;
  classId: string;
  scheduleEntryId: string;
  meetingId: string;
  joinUrl: string;
  active: boolean;
}

export interface TeamsLaunchDependencies {
  /** Must verify the bearer with Supabase Auth; never decode JWT claims by hand. */
  authenticate: (accessToken: string) => Promise<TeamsLaunchPrincipal | null>;
  /** Must query by BOTH schoolId and scheduleEntryId. */
  loadOccurrence: (schoolId: string, scheduleEntryId: string) => Promise<TeamsScheduledOccurrence | null>;
  /** Must resolve the authenticated user to one verified, active school roster row. */
  loadStudentRosterLink: (schoolId: string, authUserId: string) => Promise<VerifiedStudentRosterLink | null>;
  /** Must resolve the authenticated user to an active teacher record in this school. */
  loadTeacherLink: (schoolId: string, authUserId: string) => Promise<VerifiedTeacherLink | null>;
  /** Must query by schoolId + classId + scheduleEntryId; never accept a meeting ID from the browser. */
  loadMeetingMapping: (schoolId: string, classId: string, scheduleEntryId: string) => Promise<TeamsMeetingMapping | null>;
  now?: () => Date;
}

export type TeamsLaunchDecision =
  | { allowed: true; access: "student" | "teacher" | "manager_scope"; joinUrl: string | null }
  | { allowed: false; status: 400 | 401 | 403 | 404 | 409; code: string };

const EARLY_JOIN_WINDOW_MS = 2 * 60_000;

function nonEmpty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function validTime(value: string): number {
  const result = Date.parse(value);
  return Number.isFinite(result) ? result : Number.NaN;
}

function isTrustedTeamsJoinUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.origin === "https://teams.microsoft.com" &&\n      !url.username && !url.password && url.pathname.startsWith("/l/meetup-join/");
  } catch {
    return false;
  }
}

/** Pure policy evaluation; all inputs must already be loaded by trusted server code. */
export function evaluateTeamsLaunchAccess(input: {
  principal: TeamsLaunchPrincipal;
  occurrence: TeamsScheduledOccurrence;
  studentLink?: VerifiedStudentRosterLink | null;
  teacherLink?: VerifiedTeacherLink | null;
  meeting?: TeamsMeetingMapping | null;
  now: Date;
  /** Skip meeting lookup during the first identity-only authorization pass. */
  requireMeeting?: boolean;
}): TeamsLaunchDecision {
  const { principal, occurrence } = input;

  if (!principal.activeSchoolMembership || !nonEmpty(principal.authUserId) ||
      !nonEmpty(principal.schoolId)) {
    return { allowed: false, status: 403, code: "inactive_school_membership" };
  }
  if (principal.schoolId !== occurrence.schoolId) {
    return { allowed: false, status: 403, code: "cross_school_access_denied" };
  }
  if (!nonEmpty(occurrence.classId) || !nonEmpty(occurrence.scheduleEntryId) ||
      !nonEmpty(occurrence.teacherId)) {
    return { allowed: false, status: 404, code: "invalid_schedule_occurrence" };
  }

  // Managers receive school-scoped oversight metadata only, never a student/teacher join URL.
  if (principal.role === "manager") {
    return { allowed: true, access: "manager_scope", joinUrl: null };
  }

  if (occurrence.status !== "scheduled" && occurrence.status !== "active") {
    return { allowed: false, status: 409, code: "class_session_not_available" };
  }
  const start = validTime(occurrence.startAt);
  const end = validTime(occurrence.endAt);
  const now = input.now.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(now)) {
    return { allowed: false, status: 409, code: "invalid_session_window" };
  }
  if (now < start - EARLY_JOIN_WINDOW_MS || now >= end) {
    return { allowed: false, status: 409, code: "outside_session_window" };
  }

  if (principal.role === "student") {
    const link = input.studentLink;
    if (!link || !link.active || !link.verified || link.schoolId !== principal.schoolId ||
        link.authUserId !== principal.authUserId || link.classId !== occurrence.classId) {
      return { allowed: false, status: 403, code: "student_roster_mismatch" };
    }
  } else if (principal.role === "teacher") {
    const link = input.teacherLink;
    if (!link || !link.active || link.schoolId !== principal.schoolId ||
        link.authUserId !== principal.authUserId || link.teacherId !== occurrence.teacherId) {
      return { allowed: false, status: 403, code: "teacher_assignment_mismatch" };
    }
  } else {
    return { allowed: false, status: 403, code: "role_not_allowed" };
  }

  if (input.requireMeeting === false) {
    return { allowed: true, access: principal.role, joinUrl: null };
  }

  const meeting = input.meeting;
  if (!meeting || !meeting.active || meeting.schoolId !== principal.schoolId ||
      meeting.classId !== occurrence.classId ||
      meeting.scheduleEntryId !== occurrence.scheduleEntryId ||
      !nonEmpty(meeting.meetingId) || !isTrustedTeamsJoinUrl(meeting.joinUrl)) {
    return { allowed: false, status: 404, code: "teams_meeting_mapping_unavailable" };
  }

  return {
    allowed: true,
    access: principal.role,
    joinUrl: meeting.joinUrl,
  };
}

function json(body: unknown, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
}

/**
 * HTTP handler factory for a future Supabase Edge Function.
 * Request body accepts ONLY schedule_entry_id. Extra fields are rejected so a
 * modified client cannot nominate a school, class, role, meeting, or URL.
 */
export function createTeamsLaunchHandler(dependencies: TeamsLaunchDependencies) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return json({ error: "method_not_allowed" }, 405);

    const authorization = request.headers.get("authorization") ?? "";
    const match = authorization.match(/^Bearer\s+(\S+)$/i);
    if (!match) return json({ error: "authentication_required" }, 401);

    let body: Record<string, unknown>;
    try {
      const parsed: unknown = await request.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return json({ error: "invalid_request_body" }, 400);
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return json({ error: "invalid_request_body" }, 400);
    }

    const keys = Object.keys(body);
    if (keys.some((key) => key !== "schedule_entry_id") ||
        !nonEmpty(body.schedule_entry_id) ||
        body.schedule_entry_id.length > 120 ||
        !/^[A-Za-z0-9._:-]+$/.test(body.schedule_entry_id)) {
      return json({ error: "only_schedule_entry_id_is_accepted" }, 400);
    }

    try {
      const principal = await dependencies.authenticate(match[1]);
      if (!principal) return json({ error: "invalid_session" }, 401);
      if (!principal.activeSchoolMembership || !nonEmpty(principal.schoolId) ||
          !nonEmpty(principal.authUserId)) {
        return json({ error: "inactive_school_membership" }, 403);
      }

      const occurrence = await dependencies.loadOccurrence(
        principal.schoolId,
        body.schedule_entry_id,
      );
      if (!occurrence || occurrence.schoolId !== principal.schoolId ||\n          occurrence.scheduleEntryId !== body.schedule_entry_id) {\n        return json({ error: "schedule_occurrence_not_found" }, 404);\n      }

      if (principal.role === "manager") {
        const decision = evaluateTeamsLaunchAccess({
          principal, occurrence, now: (dependencies.now ?? (() => new Date()))(),
        });
        if (!decision.allowed) return json({ error: decision.code }, decision.status);
        return json({
          access: "manager_scope",
          schedule_entry_id: occurrence.scheduleEntryId,
          class_code: occurrence.classCode,
          session_status: occurrence.status,
        }, 200);
      }

      const [studentLink, teacherLink] = await Promise.all([
        principal.role === "student"
          ? dependencies.loadStudentRosterLink(principal.schoolId, principal.authUserId)
          : Promise.resolve(null),
        principal.role === "teacher"
          ? dependencies.loadTeacherLink(principal.schoolId, principal.authUserId)
          : Promise.resolve(null),
      ]);

      // First authorize school, role, roster/teacher assignment and session window.
      const identityDecision = evaluateTeamsLaunchAccess({
        principal, occurrence, studentLink, teacherLink, now: (dependencies.now ?? (() => new Date()))(),
        requireMeeting: false,
      });
      if (!identityDecision.allowed) {
        return json({ error: identityDecision.code }, identityDecision.status);
      }

      // Only after identity authorization do we resolve the server-owned meeting mapping.
      const meeting = await dependencies.loadMeetingMapping(
        principal.schoolId,
        occurrence.classId,
        occurrence.scheduleEntryId,
      );
      const decision = evaluateTeamsLaunchAccess({
        principal, occurrence, studentLink, teacherLink, meeting,
        now: (dependencies.now ?? (() => new Date()))(),
      });
      if (!decision.allowed) return json({ error: decision.code }, decision.status);
      return json({
        access: decision.access,
        schedule_entry_id: occurrence.scheduleEntryId,
        class_code: occurrence.classCode,
        join_url: decision.joinUrl,
      }, 200);
    } catch {
      // Do not leak database errors, provider tokens, or authorization internals.
      return json({ error: "launch_authorization_unavailable" }, 503);
    }
  };
}
