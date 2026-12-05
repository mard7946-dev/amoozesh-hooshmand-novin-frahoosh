import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const MAX_FILE_SIZE = 5 * 1024 * 1024;
const BUCKET = "classroom-board-files";
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "application/pdf"]);
const safeName = (value: string) => value.normalize("NFKC").replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(-100) || "classroom-file";

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  const apiKey = req.headers.get("apikey") ?? "";
  if (!token || !apiKey) return reply({ message: "برای استفاده از تخته باید وارد سامانه شوید." }, 401);

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  if (!url || !serviceKey) return reply({ message: "سرویس فایل کلاس موقتاً در دسترس نیست." }, 503);
  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    const { data: authData, error: authError } = await admin.auth.getUser(token);
    if (authError || !authData.user) return reply({ message: "نشست معتبر نیست؛ دوباره وارد سامانه شوید." }, 401);

    const form = await req.formData();
    const file = form.get("file");
    const roomId = Number(form.get("room_id"));
    const scheduleEntryId = Number(form.get("schedule_entry_id"));
    const activeRole = String(form.get("active_role") ?? "");
    if (!(file instanceof File) || !Number.isInteger(roomId) || roomId <= 0 ||
        !Number.isInteger(scheduleEntryId) || scheduleEntryId <= 0) {
      return reply({ message: "فایل یا شناسه کلاس معتبر نیست." }, 400);
    }
    if (!ALLOWED_TYPES.has(file.type)) return reply({ message: "فقط عکس JPG، PNG، WebP یا فایل PDF مجاز است." }, 415);
    if (file.size <= 0 || file.size > MAX_FILE_SIZE) return reply({ message: "حجم فایل باید حداکثر ۵ مگابایت باشد." }, 413);

    const authorizationResult = await fetch(url + "/functions/v1/classroom-authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: apiKey, Authorization: "Bearer " + token },
      body: JSON.stringify({ room_id: roomId, schedule_entry_id: scheduleEntryId, active_role: activeRole }),
    });
    const access = await authorizationResult.json().catch(() => ({}));
    if (!authorizationResult.ok || !access.ok || !access.room || Number(access.room.id) !== roomId) {
      return reply({ message: access.message || "دسترسی شما به این کلاس تأیید نشد." }, 403);
    }
    const role = String(access.profile?.role ?? "").toLowerCase();
    if (role !== "teacher" && role !== "manager" && role !== "educational" && role !== "executive" && role !== "deputy") {
      return reply({ message: "فقط دبیر یا مدیر مجاز می‌تواند روی تخته فایل قرار دهد." }, 403);
    }
    const { data: account } = await admin.from("account_settings")
      .select("tenant_school_id").eq("auth_user_id", authData.user.id).maybeSingle();
    const schoolId = String(account?.tenant_school_id ?? "");
    if (!schoolId) return reply({ message: "مدرسه حساب کاربری مشخص نیست." }, 403);

    const path = schoolId + "/" + roomId + "/" + crypto.randomUUID() + "-" + safeName(file.name);
    const { error: uploadError } = await admin.storage.from(BUCKET).upload(path, file, {
      contentType: file.type, upsert: false, cacheControl: "3600",
    });
    if (uploadError) {
      console.error("classroom board upload failed", uploadError.message);
      return reply({ message: "ذخیره فایل آموزشی انجام نشد." }, 500);
    }
    const { data: signed, error: signError } = await admin.storage.from(BUCKET).createSignedUrl(path, 60 * 60 * 24 * 7);
    if (signError || !signed?.signedUrl) {
      await admin.storage.from(BUCKET).remove([path]);
      console.error("classroom board signed URL failed", signError?.message);
      return reply({ message: "لینک امن نمایش فایل ساخته نشد." }, 500);
    }
    return reply({ ok: true, file: {
      path, signed_url: signed.signedUrl, name: file.name.slice(0, 180),
      mime_type: file.type, size: file.size,
    } });
  } catch (error) {
    console.error("classroom-board-files failed", error instanceof Error ? error.message : String(error));
    return reply({ message: "پردازش فایل آموزشی انجام نشد." }, 500);
  }
});
