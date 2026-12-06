import { createClient } from "npm:@supabase/supabase-js@2";
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" },
});
const clean = (v: unknown) => String(v ?? "").trim();
const norm = (v: unknown) => clean(v).toLocaleLowerCase("fa")
  .replace(/[يى]/g, "ی").replace(/ك/g, "ک");
const PUBLISHABLE_KEY = "sb_publishable_esNNTGYl6aXb6FlINJxPKA_Dl6KuInP";
function adminClient() {
  const url = clean(Deno.env.get("SUPABASE_URL"));
  let key = clean(Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"));
  const raw = clean(Deno.env.get("SUPABASE_SECRET_KEYS"));
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      const candidate = typeof parsed === "string" ? parsed : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    } catch { if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw; }
  }
  if (!url || !key) throw new Error("پیکربندی امن پایگاه داده موجود نیست.");
  return { url, admin: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }) };
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const bearer = clean(req.headers.get("authorization")).replace(/^Bearer\s+/i, "");
  if (!bearer) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);
  try {
    const { url, admin } = adminClient();
    const { data: authData, error: authError } = await admin.auth.getUser(bearer);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست." }, 401);
    const body = await req.json().catch(() => ({}));
    const action = clean(body.action);
    const sessionId = clean(body.session_id);
    if (!["join", "leave", "report"].includes(action) || (action !== "report" && !/^[0-9a-f-]{36}$/i.test(sessionId))) {
      return reply({ message: "اطلاعات ثبت حضور معتبر نیست." }, 400);
    }
    const { data: account, error: accountError } = await admin.from("account_settings")
      .select("national_code,display_name,role,tenant_school_id,auth_user_id")
      .eq("auth_user_id", authData.user.id).maybeSingle();
    if (accountError || !account?.tenant_school_id) return reply({ message: "حساب به مدرسه متصل نیست." }, 403);
    if (action === "leave") {
      const { data, error } = await admin.from("classroom_attendance")
        .update({ left_at: new Date().toISOString() })
        .eq("session_id", sessionId).eq("auth_user_id", authData.user.id)
        .eq("tenant_school_id", account.tenant_school_id).is("left_at", null)
        .select("id").maybeSingle();
      if (error) throw error;
      return reply({ ok: true, closed: Boolean(data) });
    }
    const roomId = Number(body.room_id), scheduleEntryId = Number(body.schedule_entry_id);
    if (!Number.isSafeInteger(roomId) || roomId < 1 || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1) {
      return reply({ message: "شناسه کلاس یا زنگ معتبر نیست." }, 400);
    }
    const authorization = await fetch(url + "/functions/v1/classroom-authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": PUBLISHABLE_KEY, "Authorization": "Bearer " + bearer },
      body: JSON.stringify({ room_id: roomId, schedule_entry_id: scheduleEntryId, active_role: clean(body.active_role) }),
    });
    const allowed = await authorization.json().catch(() => ({}));
    if (!authorization.ok || !allowed.ok || !allowed.room) return reply({ message: allowed.message || "مجوز ثبت حضور تأیید نشد." }, authorization.status || 403);
    const role = norm(allowed.profile?.role || account.role);
    if (action === "report") {
      const isStaff = ["teacher", "دبیر", "معلم", "manager", "مدیر", "مدیریت", "deputy", "معاون", "educational", "executive", "cultural"].includes(role);
      if (!isStaff) return reply({ message: "دسترسی به گزارش حضور فقط برای دبیر و مدیریت مجاز است." }, 403);
      const day = clean(body.date);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return reply({ message: "تاریخ گزارش معتبر نیست." }, 400);
      const start = new Date(day + "T00:00:00+03:30");
      const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
      if (!Number.isFinite(start.getTime())) return reply({ message: "تاریخ گزارش معتبر نیست." }, 400);
      const { data: rows, error: reportError } = await admin.from("classroom_attendance")
        .select("participant_name,participant_role,class_name,joined_at,left_at")
        .eq("tenant_school_id", account.tenant_school_id).eq("room_id", roomId)
        .eq("schedule_entry_id", scheduleEntryId).eq("participant_role", "student").gte("joined_at", start.toISOString())
        .lt("joined_at", end.toISOString()).order("joined_at", { ascending: true }).limit(1000);
      if (reportError) throw reportError;
      return reply({ ok: true, date: day, rows: rows ?? [] });
    }
    if (!["student", "teacher", "دبیر", "معلم"].includes(role)) return reply({ message: "ثبت حضور برای این نقش مجاز نیست." }, 403);
    let name = clean(allowed.profile?.display_name) || clean(account.display_name);
    let className = clean(allowed.profile?.class_name);
    if (role === "student" || role.includes("دانش‌آموز") || role.includes("دانش آموز")) {
      const { data: student, error } = await admin.from("students").select("first_name,last_name,class_name")
        .eq("national_code", clean(account.national_code)).eq("tenant_school_id", account.tenant_school_id).maybeSingle();
      if (error || !student) return reply({ message: "پرونده دانش‌آموز در مدرسه پیدا نشد." }, 403);
      name = [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" ");
      className = clean(student.class_name);
    }
    if (!name) return reply({ message: "نام شرکت‌کننده در پرونده مدرسه ثبت نشده است." }, 403);
    const { error: insertError } = await admin.from("classroom_attendance").insert({
      session_id: sessionId, tenant_school_id: account.tenant_school_id,
      room_id: roomId, schedule_entry_id: scheduleEntryId,
      auth_user_id: authData.user.id, participant_name: name,
      participant_role: role, class_name: className,
    });
    if (insertError) {
      if (insertError.code === "23505") return reply({ ok: true, duplicate: true });
      throw insertError;
    }
    return reply({ ok: true, participant_name: name });
  } catch (error) {
    console.error("classroom-attendance failed", String(error));
    return reply({ message: "ثبت حضور انجام نشد؛ گزارش این ورود ذخیره نشد." }, 503);
  }
});
