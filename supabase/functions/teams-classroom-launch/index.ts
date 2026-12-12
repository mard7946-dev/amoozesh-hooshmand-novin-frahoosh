import { createClient } from "npm:@supabase/supabase-js@2";
import { createTeamsLaunchHandler, type TeamsLaunchDependencies, type TeamsLaunchPrincipal } from "../../../classroom/teams/launch-authorization.ts";
import {
  getTehranClock,
  isDailyActivationActive,
  isScheduleEntryEnabledForDate,
  isScheduleSlotActive,
  tehranDateTimeToIso,
} from "../_shared/classroom-schedule.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const clean = (v: unknown) => String(v ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const norm = (v: unknown) => clean(v).normalize("NFKC")
  .replace(/[يى]/g, "ی").replace(/ك/g, "ک")
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/\s+/g, " ").toLocaleLowerCase("fa");
const reply = (body: unknown, status: number, req: Request) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" } });

function getServiceKey(): string {
  let key = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const raw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (!raw) return key;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "string") key = parsed.trim() || key;
    else if (parsed && typeof parsed === "object") {
      const item = parsed as Record<string, unknown>;
      const candidate = item.default ?? item.service_role ?? item.serviceRole ?? item.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    }
  } catch {
    if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw;
  }
  return key;
}

function roleOf(value: unknown): TeamsLaunchPrincipal["role"] | null {
  const role = norm(value);
  if (["manager","مدیر","مدیریت","مدیر مدرسه","مدیریت مدرسه"].includes(role)) return "manager";
  if (["teacher","دبیر","دبیران","معلم"].includes(role)) return "teacher";
  if (["student","دانش آموز","دانش‌آموز","دانش‌آموزان"].includes(role)) return "student";
  return null;
}
function subscriptionIsActive(rows: any[] | null, now: Date): boolean {
  return (rows ?? []).some(row => {
    if (!["active","past_due"].includes(clean(row.status))) return false;
    const start = Date.parse(row.starts_at), end = Date.parse(row.ends_at);
    const grace = Math.max(0, Math.min(365, Number(row.grace_days) || 0));
    return Number.isFinite(start) && Number.isFinite(end) &&
      now.getTime() >= start && now.getTime() <= end + grace * 86_400_000;
  });
}
function dateTime(date: string, time: unknown): string | null {
  return tehranDateTimeToIso(date, clean(time));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ error: "method_not_allowed" }, 405, req);

  const url = clean(Deno.env.get("SUPABASE_URL"));
  const serviceKey = getServiceKey();
  if (!url || !serviceKey) return reply({ error: "launch_service_unavailable" }, 503, req);

  try {
    const db = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    // Per-request verified school context; avoids a second, fail-open school lookup.
    let verifiedSchoolCode = "";
    const dependencies: TeamsLaunchDependencies = {
      authenticate: async (token) => {
        const { data: auth, error: authError } = await db.auth.getUser(token);
        if (authError || !auth.user) return null;

        const { data: profiles, error: profileError } = await db.from("account_settings")
          .select("username,national_code,role,auth_user_id,tenant_school_id")
          .eq("auth_user_id", auth.user.id).limit(2);
        if (profileError || !profiles || profiles.length !== 1) return null;
        const profile = profiles[0];
        const role = roleOf(profile.role);
        if (!role || profile.auth_user_id !== auth.user.id || !profile.tenant_school_id) return null;

        const schoolId = String(profile.tenant_school_id);
        const [membershipsResult, schoolResult, subscriptionsResult, flagResult] = await Promise.all([
          db.from("school_memberships").select("role,is_active")
            .eq("school_id", schoolId).eq("auth_user_id", auth.user.id).eq("is_active", true).limit(20),
          db.from("schools").select("status,school_code,online_class_enabled")
            .eq("id", schoolId).maybeSingle(),
          db.from("school_subscriptions").select("status,starts_at,ends_at,grace_days")
            .eq("school_id", schoolId).in("status", ["active","past_due"]).limit(10),
          db.from("platform_feature_flags").select("enabled")
            .eq("flag_key", "classroom_online_enabled").maybeSingle(),
        ]);
        if (membershipsResult.error || schoolResult.error || subscriptionsResult.error || flagResult.error) return null;
        const membershipMatches = (membershipsResult.data ?? []).some(item =>
          item.is_active === true && roleOf(item.role) === role);
        const school = schoolResult.data;
        if (!school) return null;
        verifiedSchoolCode = clean(school.school_code).toUpperCase();
        const now = new Date();
        const subscriptionActive = subscriptionIsActive(subscriptionsResult.data, now);
        const schoolActive = school?.status === "active";
        const activeSchoolMembership = membershipMatches && schoolActive && subscriptionActive;
        const onlineClassEnabled = role === "manager" ? true :
          school?.online_class_enabled === true && flagResult.data?.enabled === true;
        return {
          authUserId: auth.user.id,
          schoolId,
          role,
          activeSchoolMembership,
          onlineClassEnabled,
        };
      },

      loadOccurrence: async (schoolId, scheduleEntryId) => {
        const { data: rows, error } = await db.from("weekly_schedule_entries")
          .select("id,class_name,weekday,period,teacher_username,online_class_id,start_time,end_time,day_enabled,activated_at,tenant_school_id")
          .eq("id", Number(scheduleEntryId)).eq("tenant_school_id", schoolId).limit(2);
        if (error || !rows || rows.length !== 1) return null;
        const entry = rows[0];
        if (!entry.online_class_id || !clean(entry.class_name)) return null;

        const { data: room, error: roomError } = await db.from("online_classes")
          .select("id,status,duration,tenant_school_id")
          .eq("id", entry.online_class_id).eq("tenant_school_id", schoolId).maybeSingle();
        if (roomError || !room) return null;

        const now = new Date();
        const clock = getTehranClock(now);
        const manualMode = verifiedSchoolCode === "FRAH001";
        const duration = Math.max(5, Math.min(240, Number(room.duration) || 50));
        const activatedAt = clean(entry.activated_at);
        const manualActive = manualMode && isDailyActivationActive(activatedAt, now, duration);
        const weekdayMatches = norm(entry.weekday).replace(/\s/g, "") === norm(clock.weekday).replace(/\s/g, "");
        const enabledForDate = isScheduleEntryEnabledForDate(entry.day_enabled, activatedAt, clock.date);
        const slotActive = isScheduleSlotActive(entry.weekday, entry.start_time, entry.end_time, clock);
        const roomStatus = norm(room.status);
        const roomClosed = ["closed","ended","cancelled","canceled","لغو","لغوشده","غیرفعال","inactive","disabled"].includes(roomStatus);

        let status: "scheduled" | "active" | "cancelled" | "ended" = "scheduled";
        let startAt = dateTime(clock.date, entry.start_time) ?? "";
        let endAt = dateTime(clock.date, entry.end_time) ?? "";
        if (manualMode) {
          if (roomClosed) {
            status = roomStatus === "closed" || roomStatus === "ended" ? "ended" : "cancelled";
          } else if (manualActive) {
            const startMs = Date.parse(activatedAt);
            startAt = new Date(startMs).toISOString();
            endAt = new Date(startMs + duration * 60_000).toISOString();
            status = "active";
          } else status = "cancelled";
        } else if (!enabledForDate || !weekdayMatches) {
          status = "cancelled";
        } else if (roomClosed) {
          status = roomStatus === "closed" || roomStatus === "ended" ? "ended" : "cancelled";
        } else if (slotActive) {
          status = "active";
        }
        if (!startAt || !endAt) return null;

        return {
          schoolId,
          classId: clean(entry.class_name),
          scheduleEntryId: String(entry.id),
          teacherId: clean(entry.teacher_username),
          classCode: clean(entry.class_name),
          onlineClassId: String(entry.online_class_id),
          occurrenceDate: clock.date,
          status,
          startAt,
          endAt,
        };
      },

      loadStudentRosterLink: async (schoolId, authUserId) => {
        const { data: accounts, error: accountError } = await db.from("account_settings")
          .select("national_code,role,auth_user_id,tenant_school_id")
          .eq("auth_user_id", authUserId).eq("tenant_school_id", schoolId).limit(2);
        if (accountError || !accounts || accounts.length !== 1 || roleOf(accounts[0].role) !== "student") return null;
        const code = clean(accounts[0].national_code);
        if (!code) return null;
        const { data: students, error } = await db.from("students")
          .select("id,class_name,national_code").eq("tenant_school_id", schoolId).eq("national_code", code).limit(2);
        if (error || !students || students.length !== 1 || !clean(students[0].class_name)) return null;
        return { schoolId, authUserId, classId: clean(students[0].class_name), active: true, verified: true };
      },

      loadTeacherLink: async (schoolId, authUserId) => {
        const { data: accounts, error } = await db.from("account_settings")
          .select("username,role,auth_user_id,tenant_school_id")
          .eq("auth_user_id", authUserId).eq("tenant_school_id", schoolId).limit(2);
        if (error || !accounts || accounts.length !== 1 || roleOf(accounts[0].role) !== "teacher") return null;
        const username = clean(accounts[0].username);
        if (!username) return null;
        return { schoolId, authUserId, teacherId: username, active: true };
      },

      loadMeetingMapping: async (schoolId, classId, scheduleEntryId, onlineClassId, occurrenceDate) => {
        const { data: row, error } = await db.from("teams_class_meetings")
          .select("tenant_school_id,schedule_entry_id,online_class_id,occurrence_date,class_name,teams_meeting_id,join_url,status")
          .eq("tenant_school_id", schoolId).eq("schedule_entry_id", Number(scheduleEntryId))
          .eq("online_class_id", Number(onlineClassId)).eq("occurrence_date", occurrenceDate).maybeSingle();
        if (error || !row) return null;
        return {
          schoolId: String(row.tenant_school_id),
          classId: clean(row.class_name),
          scheduleEntryId: String(row.schedule_entry_id),
          onlineClassId: String(row.online_class_id),
          occurrenceDate: String(row.occurrence_date),
          meetingId: clean(row.teams_meeting_id),
          joinUrl: clean(row.join_url),
          active: row.status === "provisioned" && clean(row.teams_meeting_id).length > 0 && clean(row.join_url).length > 0,
        };
      },
    };
    return await createTeamsLaunchHandler(dependencies)(req);
  } catch (error) {
    console.error("teams-classroom-launch failed", String(error));
    return reply({ error: "launch_authorization_unavailable" }, 503, req);
  }
});
