import { createClient } from "npm:@supabase/supabase-js@2";
import { resolveAuthorizedClassroomFileScope } from "../_shared/classroom-file-scope.mjs";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json; charset=utf-8" } });
const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const BUCKET = "classroom-board-files";
const MAX_FILE_SIZE = 15 * 1024 * 1024;
const allowedTypes: Record<string, string[]> = {
  "application/pdf": [".pdf"],
  "image/jpeg": [".jpg", ".jpeg"],
  "image/png": [".png"],
  "image/webp": [".webp"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": [".docx"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": [".pptx"],
  "text/plain": [".txt"],
};
function serviceKeyFromEnv() {
  let key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const bundleRaw = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (bundleRaw) {
    try {
      const bundle = JSON.parse(bundleRaw);
      const candidate = typeof bundle === "string" ? bundle : bundle.default ?? bundle.service_role ?? bundle.serviceRole ?? bundle.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
    } catch {
      if (bundleRaw.startsWith("sb_secret_") || bundleRaw.startsWith("eyJ")) key = bundleRaw;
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
  if (!bearer || !publishableKey) return reply({ message: "ابتدا از پنل فراهوش وارد شوید." }, 401);
  if (!url || !serviceKey) return reply({ message: "فضای امن فایل کلاس تنظیم نشده است." }, 503);
  try {
    const contentType = req.headers.get("content-type") ?? "";
    let action = "", roomId = 0, scheduleEntryId = 0, activeRole = "";
    let offset = 0, limit = 30, fileName = "", fileSize = 0, mimeType = "", uploadId = "";
    let file: File | null = null;
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      action = clean(form.get("action")); roomId = Number(form.get("room_id"));
      scheduleEntryId = Number(form.get("schedule_entry_id")); activeRole = clean(form.get("active_role"));
      const candidate = form.get("file"); if (candidate instanceof File) file = candidate;
    } else {
      const body = await req.json().catch(() => ({}));
      action = clean(body?.action); roomId = Number(body?.room_id);
      scheduleEntryId = Number(body?.schedule_entry_id); activeRole = clean(body?.active_role);
      offset = Number(body?.offset ?? 0); limit = Number(body?.limit ?? 30);
      fileName = clean(body?.file_name); fileSize = Number(body?.file_size ?? 0);
      mimeType = clean(body?.mime_type); uploadId = clean(body?.upload_id);
    }
    if (!["upload", "list", "prepare_upload"].includes(action)) return reply({ message: "عملیات فایل معتبر نیست." }, 400);
    if (!Number.isSafeInteger(roomId) || roomId < 1 || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1) {
      return reply({ message: "کلاس و زنگ برنامه هفتگی معتبر نیست." }, 400);
    }
    // Reuse the authenticated classroom gate to bind the token to its roster,
    // school, role, room and exact weekly schedule entry.
    const authorizationResponse = await fetch(url + "/functions/v1/classroom-authorize", {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: publishableKey, Authorization: "Bearer " + bearer },
      body: JSON.stringify({ room_id: roomId, schedule_entry_id: scheduleEntryId, active_role: activeRole }),
    });
    const authorization = await authorizationResponse.json().catch(() => ({}));
    if (!authorizationResponse.ok || !authorization?.ok || !authorization?.profile || !authorization?.room) {
      return reply({ message: authorization?.message || "مجوز دسترسی به فایل‌های این کلاس تأیید نشد." }, authorizationResponse.status || 403);
    }
    const role = clean(authorization.profile.role).toLocaleLowerCase("fa");
    const isTeacher = ["teacher", "دبیر", "معلم"].includes(role);
    const isStudent = ["student", "دانش‌آموز", "دانش آموز"].includes(role);
    const isManager = ["manager", "مدیر", "مدیریت"].includes(role);
    if (!isTeacher && !isStudent && !isManager) return reply({ message: "فقط اعضای مجاز کلاس و مدیریت مدرسه می‌توانند فایل ارسال یا دریافت کنند." }, 403);
    if (Number(authorization.room.id) !== roomId || Number(authorization.room.schedule_entry_id) !== scheduleEntryId) {
      return reply({ message: "کلاس و زنگ انتخاب‌شده با مجوز سرور همخوانی ندارد." }, 403);
    }
    let fileScope;
    try {
      fileScope = resolveAuthorizedClassroomFileScope({
        authorization,
        requestedRoomId: roomId,
        requestedScheduleEntryId: scheduleEntryId,
      });
    } catch {
      return reply({ message: "محدودهٔ امن فایل‌های این کلاس با مجوز سرور همخوانی ندارد." }, 403);
    }
    if (action === "list" && (!Number.isSafeInteger(offset) || offset < 0 || offset > 100000 ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > 50)) {
      return reply({ message: "درخواست صفحه‌بندی فایل‌ها معتبر نیست." }, 400);
    }
    const prefix = fileScope.prefix;
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const storage = admin.storage.from(BUCKET);
    if (action === "prepare_upload") {
      const extension = (fileName.match(/\.[^.]+$/)?.[0] ?? "").toLocaleLowerCase("en");
      const extensions = allowedTypes[mimeType];
      if (!fileName || !Number.isSafeInteger(fileSize) || fileSize < 1 || fileSize > MAX_FILE_SIZE ||
        !extensions || !extensions.includes(extension) ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(uploadId)) {
        return reply({ message: "مشخصات فایل برای بارگذاری امن و قابل ادامه معتبر نیست." }, 400);
      }
      const safeName = fileName.normalize("NFKC").replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^\.+/g, "").slice(0, 80) || "class-file";
      const objectPath = prefix + "/" + uploadId + "-" + safeName;
      const { data: signedUpload, error: signedUploadError } = await storage.createSignedUploadUrl(objectPath, { upsert: true });
      if (signedUploadError || !signedUpload?.token) {
        console.error("classroom-files signed upload preparation failed", signedUploadError?.message ?? "missing upload token");
        return reply({ message: "آماده‌سازی بارگذاری قابل ادامه انجام نشد؛ دوباره تلاش کنید." }, 503);
      }
      return reply({ ok: true, upload: { path: objectPath, token: signedUpload.token, name: safeName, size: fileSize, mime_type: mimeType } });
    }
    if (action === "upload") {
      if (!file || file.size < 1) return reply({ message: "فایل معتبری انتخاب نشده است." }, 400);
      if (file.size > MAX_FILE_SIZE) return reply({ message: "حجم هر فایل باید حداکثر ۱۵ مگابایت باشد." }, 413);
      const extension = (file.name.match(/\.[^.]+$/)?.[0] ?? "").toLocaleLowerCase("en");
      const extensions = allowedTypes[file.type];
      if (!extensions || !extensions.includes(extension)) {
        return reply({ message: "فقط PDF، تصویر، فایل Word/Excel/PowerPoint جدید و متن ساده مجاز است." }, 415);
      }
      const safeName = file.name.normalize("NFKC").replace(/[^\p{L}\p{N}._-]+/gu, "_").replace(/^\.+/g, "").slice(0, 80) || "class-file";
      const objectPath = prefix + "/" + crypto.randomUUID() + "-" + safeName;
      const { error: uploadError } = await storage.upload(objectPath, file, { contentType: file.type, cacheControl: "3600", upsert: false });
      if (uploadError) {
        console.error("classroom-files upload failed", uploadError.message);
        return reply({ message: "بارگذاری فایل انجام نشد؛ دوباره تلاش کنید." }, 503);
      }
      return reply({ ok: true, file: { name: safeName, size: file.size, mime_type: file.type } });
    }
    const { data: objects, error: listError } = await storage.list(prefix, { limit, offset, sortBy: { column: "created_at", order: "desc" } });
    if (listError) {
      console.error("classroom-files list failed", listError.message);
      return reply({ message: "فهرست فایل‌های کلاس دریافت نشد." }, 503);
    }
    const files = [];
    const eligibleObjects = (objects ?? []).filter((object) => object?.name && object.id !== null);
    // Sign in small concurrent batches: serial signing can exceed the Edge Function
    // execution window when a class has many shared files.
    for (let offset = 0; offset < eligibleObjects.length; offset += 8) {
      const batch = eligibleObjects.slice(offset, offset + 8);
      const signedBatch = await Promise.all(batch.map(async (object) => {
        const objectPath = prefix + "/" + object.name;
        const { data: signed, error: signedError } = await storage.createSignedUrl(objectPath, 900, { download: true });
        if (signedError || !signed?.signedUrl) {
          console.error("classroom-files signed URL failed", signedError?.message ?? "missing signed URL");
          return null;
        }
        return {
          name: object.name.replace(/^[0-9a-f-]{36}-/i, ""),
          size: Number(object.metadata?.size ?? 0),
          mime_type: clean(object.metadata?.mimetype),
          created_at: clean(object.created_at),
          signed_url: signed.signedUrl,
        };
      }));
      files.push(...signedBatch.filter(Boolean));
    }
    const hasMore = (objects ?? []).length === limit;
    return reply({ ok: true, files, next_offset: hasMore ? offset + (objects ?? []).length : null, has_more: hasMore });
  } catch (error) {
    console.error("classroom-files failed", String(error));
    return reply({ message: "عملیات ارسال یا دریافت فایل انجام نشد؛ دوباره تلاش کنید." }, 500);
  }
});
