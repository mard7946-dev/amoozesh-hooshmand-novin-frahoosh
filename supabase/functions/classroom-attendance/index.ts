import { createClient } from "npm:@supabase/supabase-js@2";
import { isMatchingOpenAttendanceSession, resolveAuthorizedAttendanceScope } from "../_shared/classroom-attendance-scope.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const activityTypes = new Set(["board_connected","board_action","audio_speaking","file_upload","file_open","file_download","chat_message","screen_share"]);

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

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const bearer = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const publishableKey = (req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "").trim();
  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const serviceKey = serviceKeyFromEnv();
  if (!bearer || !publishableKey) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);
  if (!url || !serviceKey) return reply({ message: "سرویس ثبت حضور کلاس تنظیم نشده است." }, 503);

  try {
    const body = await req.json().catch(() => ({}));
    const action = clean(body?.action);
    const sessionId = clean(body?.session_id);
    const roomId = Number(body?.room_id);
    const scheduleEntryId = Number(body?.schedule_entry_id);
    const activeRole = clean(body?.active_role);
    if (!uuidPattern.test(sessionId)) return reply({ message: "شناسه نشست حضور معتبر نیست." }, 400);
    if (!["join","heartbeat","leave"].includes(action)) return reply({ message: "عملیات ثبت حضور معتبر نیست." }, 400);

    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: authData, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد سامانه شوید." }, 401);
    const now = new Date().toISOString();

    if (action === "leave") {
      const reason = ["normal_exit","bell_ended","browser_closed","connection_lost"].includes(clean(body?.reason))
        ? clean(body.reason) : "normal_exit";
      const { data, error } = await admin.from("classroom_attendance")
        .update({ left_at: now, last_seen_at: now, disconnect_reason: reason })
        .eq("session_id", sessionId).eq("auth_user_id", authData.user.id)
        .is("left_at", null).select("id").maybeSingle();
      if (error) throw error;
      return reply({ ok: true, closed: Boolean(data), server_now: now });
    }

    if (!Number.isSafeInteger(roomId) || roomId < 1 || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1) {
      return reply({ message: "کلاس و زنگ برنامه هفتگی معتبر نیست." }, 400);
    }
    const authorizationResponse = await fetch(url + "/functions/v1/classroom-authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: publishableKey, Authorization: "Bearer " + bearer },
      body: JSON.stringify({ room_id: roomId, schedule_entry_id: scheduleEntryId, active_role: activeRole }),
    });
    const authorization = await authorizationResponse.json().catch(() => ({}));
    if (!authorizationResponse.ok || !authorization?.ok || !authorization?.profile || !authorization?.room) {
      return reply({ message: authorization?.message || "مجوز ثبت حضور این زنگ تأیید نشد." }, authorizationResponse.status || 403);
    }
    let attendanceScope;
    try {
      attendanceScope = resolveAuthorizedAttendanceScope({
        authorization,
        requestedRoomId: roomId,
        requestedScheduleEntryId: scheduleEntryId,
      });
    } catch {
      return reply({ message: "کلاس و زنگ با مجوز سرور همخوانی ندارد." }, 403);
    }
    const role = clean(authorization.profile.role).toLocaleLowerCase("fa");
    if (!["teacher","دبیر","معلم","student","دانش‌آموز","دانش آموز"].includes(role)) {
      return reply({ message: "ثبت حضور فقط برای دبیر و دانش‌آموز عضو کلاس مجاز است." }, 403);
    }
    const profile = authorization.profile;
    const baseRow = {
      session_id: sessionId,
      tenant_school_id: attendanceScope.schoolId,
      room_id: attendanceScope.roomId,
      schedule_entry_id: attendanceScope.scheduleEntryId,
      auth_user_id: authData.user.id,
      participant_name: clean(profile.display_name) || clean(profile.username) || "کاربر کلاس",
      participant_role: ["teacher","دبیر","معلم"].includes(role) ? "teacher" : "student",
      class_name: attendanceScope.className,
      classroom_group_id: attendanceScope.groupId,
      last_seen_at: now,
    };

    if (action === "join") {
      const { error: insertError } = await admin.from("classroom_attendance").upsert({
        ...baseRow, joined_at: now, left_at: null, disconnect_reason: null,
      }, { onConflict: "session_id", ignoreDuplicates: true });
      if (insertError) throw insertError;
    } else {
      const { data: updated, error: updateError } = await admin.from("classroom_attendance")
        .update({ last_seen_at: now })
        .eq("session_id", sessionId).eq("auth_user_id", authData.user.id)
         .eq("tenant_school_id", clean(profile.tenant_school_id)).eq("room_id", roomId).eq("schedule_entry_id", scheduleEntryId).is("left_at", null)
        .select("id").maybeSingle();
      if (updateError) throw updateError;
      if (!updated) return reply({ message: "نشست حضور پیدا نشد یا قبلاً بسته شده است." }, 404);
    }

    // Re-read the session after join/heartbeat. A caller-supplied UUID alone
    // must never be enough to attach teacher activity to somebody else's row.
    const { data: ownedSession, error: ownedSessionError } = await admin.from("classroom_attendance")
      .select("session_id,auth_user_id,tenant_school_id,room_id,schedule_entry_id,class_name,classroom_group_id,left_at")
      .eq("session_id", sessionId)
      .eq("auth_user_id", authData.user.id)
      .eq("tenant_school_id", attendanceScope.schoolId)
      .eq("room_id", attendanceScope.roomId)
      .eq("schedule_entry_id", attendanceScope.scheduleEntryId)
      .is("left_at", null)
      .maybeSingle();
    if (ownedSessionError) throw ownedSessionError;
    if (!isMatchingOpenAttendanceSession(ownedSession, {
      sessionId,
      authUserId: authData.user.id,
      schoolId: attendanceScope.schoolId,
      roomId: attendanceScope.roomId,
      scheduleEntryId: attendanceScope.scheduleEntryId,
      className: attendanceScope.className,
      groupId: attendanceScope.groupId,
    })) {
      return reply({ message: "نشست فعال متعلق به این حساب و همین کلاس تأیید نشد." }, 409);
    }

    const activities = Array.isArray(body?.activities) ? body.activities.slice(0, 20) : [];
    if (activities.length) {
      if (baseRow.participant_role !== "teacher") return reply({ message: "ثبت شاخص‌های عملکرد فقط برای دبیر مجاز است." }, 403);
      const rows = activities.filter((item: any) => activityTypes.has(clean(item?.event_type))).map((item: any) => ({
        attendance_session_id: sessionId,
        tenant_school_id: baseRow.tenant_school_id,
        room_id: roomId,
        schedule_entry_id: scheduleEntryId,
        auth_user_id: authData.user.id,
        teacher_name: baseRow.participant_name,
        class_name: baseRow.class_name,
        classroom_group_id: baseRow.classroom_group_id,
        event_type: clean(item.event_type),
        duration_seconds: Math.max(0, Math.min(60, Math.floor(Number(item.duration_seconds) || 0))),
        event_count: Math.max(1, Math.min(100, Math.floor(Number(item.event_count) || 1))),
        details: item.details && typeof item.details === "object" && !Array.isArray(item.details) ? item.details : {},
        occurred_at: now,
      }));
      if (rows.length) {
        const { error: activityError } = await admin.from("classroom_teacher_activity").insert(rows);
        if (activityError) throw activityError;
      }
    }
    return reply({ ok: true, server_now: now });
  } catch (error) {
    console.error("classroom-attendance failed", String(error));
    return reply({ message: "ثبت حضور یا فعالیت کلاس انجام نشد؛ اتصال را بررسی کنید." }, 500);
  }
});
