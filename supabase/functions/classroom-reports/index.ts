import { createClient } from "npm:@supabase/supabase-js@2";
import { getTehranClock, tehranDateTimeToIso } from "../_shared/classroom-schedule.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const norm = (value: unknown) => clean(value).toLocaleLowerCase("fa").replace(/[يى]/g,"ی").replace(/ك/g,"ک").replace(/\s+/g," ");
function serviceKeyFromEnv() {
  let key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const raw = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const candidate = typeof parsed === "string" ? parsed : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    } catch {
      if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw;
    }
  }
  return key;
}
function nextDate(value: string) {
  const date = new Date(value + "T12:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + 1);
  return date.toISOString().slice(0,10);
}
function roleKey(value: unknown) {
  const role = norm(value);
  if (role === "manager" || role.includes("مدیر")) return "manager";
  if (role === "teacher" || role.includes("دبیر") || role.includes("معلم")) return "teacher";
  if (role === "educational" || role === "educational_deputy" || role.includes("معاون آموزشی")) return "educational_deputy";
  return role;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const publishableKey = (req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "").trim();
  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const serviceKey = serviceKeyFromEnv();
  if (!bearer || !publishableKey) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);
  if (!url || !serviceKey) return reply({ message: "سرویس گزارش کلاس تنظیم نشده است." }, 503);
  try {
    const body = await req.json().catch(() => ({}));
    const reportType = clean(body?.report_type);
    if (!["student_attendance","teacher_performance"].includes(reportType)) return reply({ message: "نوع گزارش معتبر نیست." }, 400);
    const clock = getTehranClock();
    const fromDate = /^\d{4}-\d{2}-\d{2}$/.test(clean(body?.from_date)) ? clean(body.from_date) : clock.date;
    const toDate = /^\d{4}-\d{2}-\d{2}$/.test(clean(body?.to_date)) ? clean(body.to_date) : fromDate;
    if (toDate < fromDate) return reply({ message: "بازه تاریخ نامعتبر است." }, 400);
    const fromIso = tehranDateTimeToIso(fromDate, "00:00");
    const untilIso = tehranDateTimeToIso(nextDate(toDate), "00:00");
    if (!fromIso || !untilIso) return reply({ message: "تبدیل تاریخ گزارش ناموفق بود." }, 400);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد سامانه شوید." }, 401);
    const { data: profile, error: profileError } = await admin.from("account_settings")
      .select("username,display_name,role,tenant_school_id").eq("auth_user_id", authData.user.id).maybeSingle();
    if (profileError || !profile?.tenant_school_id) return reply({ message: "حساب کاربری به مدرسه متصل نیست." }, 403);
    const { data: memberships, error: membershipError } = await admin.from("school_memberships")
      .select("role").eq("school_id", profile.tenant_school_id).eq("auth_user_id", authData.user.id).eq("is_active", true);
    if (membershipError) throw membershipError;
    const roles = new Set([roleKey(profile.role), ...(memberships ?? []).map((item: any) => roleKey(item.role))]);
    const isManager = roles.has("manager");
    const isEducationalDeputy = roles.has("educational_deputy");
    const isTeacher = roles.has("teacher");
    if (reportType === "teacher_performance" && !isManager) return reply({ message: "گزارش عملکرد دبیران فقط در دسترس مدیر مدرسه است." }, 403);
    if (reportType === "student_attendance" && !isManager && !isEducationalDeputy && !isTeacher) {
      return reply({ message: "دسترسی به گزارش حضور و غیاب برای این نقش فعال نیست." }, 403);
    }

    let allowedScheduleIds: number[] | null = null;
    if (isTeacher && !isManager && !isEducationalDeputy) {
      const teacherAuthorizationResponse = await fetch(url + "/functions/v1/classroom-authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: publishableKey, Authorization: "Bearer " + bearer },
        body: JSON.stringify({ active_role: "teacher" }),
      });
      const teacherAuthorization = await teacherAuthorizationResponse.json().catch(() => ({}));
      if (!teacherAuthorizationResponse.ok || !teacherAuthorization?.ok || !Array.isArray(teacherAuthorization.schedule)) {
        return reply({ message: "فهرست زنگ‌های مجاز دبیر برای محدودسازی گزارش دریافت نشد." }, 403);
      }
      const teacherScheduleIds: number[] = teacherAuthorization.schedule.map((item: any) => Number(item.schedule_entry_id))
        .filter((id: number) => Number.isSafeInteger(id) && id > 0);
      allowedScheduleIds = teacherScheduleIds;
      if (!teacherScheduleIds.length) return reply({ ok: true, role: "teacher", rows: [], server_now: new Date().toISOString() });
    }

    const className = clean(body?.class_name);
    let attendanceQuery = admin.from("classroom_attendance").select("*")
      .eq("tenant_school_id", profile.tenant_school_id)
      .gte("joined_at", fromIso).lt("joined_at", untilIso);
    if (className) attendanceQuery = attendanceQuery.eq("class_name", className);
    if (allowedScheduleIds) attendanceQuery = attendanceQuery.in("schedule_entry_id", allowedScheduleIds);
    const { data: attendance, error: attendanceError } = await attendanceQuery.order("joined_at", { ascending: true }).limit(2000);
    if (attendanceError) throw attendanceError;

    const scheduleIds = [...new Set((attendance ?? []).map((item: any) => Number(item.schedule_entry_id)).filter((id: number) => Number.isSafeInteger(id) && id > 0))];
    const { data: scheduleRows, error: scheduleError } = scheduleIds.length
      ? await admin.from("weekly_schedule_entries").select("id,subject,period").eq("tenant_school_id", profile.tenant_school_id).in("id", scheduleIds)
      : { data: [], error: null };
    if (scheduleError) throw scheduleError;
    const scheduleById = new Map((scheduleRows ?? []).map((item: any) => [Number(item.id), item]));
    if (reportType === "student_attendance") {
      const rows = (attendance ?? []).filter((item: any) => norm(item.participant_role) === "student").map((item: any) => {
        const lesson = scheduleById.get(Number(item.schedule_entry_id));
        return { ...item, subject: clean(lesson?.subject), period: Number(lesson?.period) || null };
      });
      return reply({ ok: true, role: isManager ? "manager" : isEducationalDeputy ? "educational_deputy" : "teacher", rows, server_now: new Date().toISOString() });
    }

    const teacherRows = (attendance ?? []).filter((item: any) => norm(item.participant_role) === "teacher");
    const sessionIds = teacherRows.map((item: any) => clean(item.session_id)).filter(Boolean);
    let activities: any[] = [];
    if (sessionIds.length) {
      const { data, error } = await admin.from("classroom_teacher_activity").select("*")
        .eq("tenant_school_id", profile.tenant_school_id).in("attendance_session_id", sessionIds)
        .gte("occurred_at", fromIso).lt("occurred_at", untilIso).limit(10000);
      if (error) throw error;
      activities = data ?? [];
    }
    const rows = teacherRows.map((session: any) => {
      const events = activities.filter(event => event.attendance_session_id === session.session_id);
      const sum = (type: string) => events.filter(event => event.event_type === type).reduce((total, event) => total + Number(event.duration_seconds || 0), 0);
      const count = (type: string) => events.filter(event => event.event_type === type).reduce((total, event) => total + Number(event.event_count || 0), 0);
      return {
        ...session,
        board_connected_seconds: sum("board_connected"),
        audio_speaking_seconds: sum("audio_speaking"),
        board_actions: count("board_action"),
        file_uploads: count("file_upload"),
        file_opens: count("file_open"),
        file_downloads: count("file_download"),
        chat_messages: count("chat_message"),
        screen_shares: count("screen_share"),
      };
    });
    return reply({ ok: true, role: "manager", rows, server_now: new Date().toISOString() });
  } catch (error) {
    console.error("classroom-reports failed", String(error));
    return reply({ message: "گزارش کلاس دریافت نشد؛ کمی بعد دوباره تلاش کنید." }, 500);
  }
});
