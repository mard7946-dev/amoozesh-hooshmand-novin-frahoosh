import { createClient } from "npm:@supabase/supabase-js@2";
import { deleteLiveKitRoom } from "../_shared/livekit.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (value: unknown, max = 200) => String(value ?? "").trim().slice(0, max);
const normalizeDigits = (value: string) => value
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));

function getServiceKey(): string {
  let key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const bundle = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (!bundle) return key;
  try {
    const parsed = JSON.parse(bundle);
    const candidate = typeof parsed === "string"
      ? parsed
      : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
    if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
  } catch {
    if (bundle.startsWith("sb_secret_") || bundle.startsWith("eyJ")) key = bundle;
  }
  return key;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);

  const authorization = req.headers.get("Authorization") ?? "";
  if (!authorization.startsWith("Bearer ")) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const serviceKey = getServiceKey();
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "").trim();
  if (!url || !serviceKey || !anonKey) return reply({ message: "تنظیمات امن سرویس کامل نیست." }, 503);

  try {
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const userClient = createClient(url, anonKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: auth, error: authError } = await admin.auth.getUser(authorization.slice(7));
    if (authError || !auth.user) return reply({ message: "نشست ورود معتبر نیست؛ دوباره وارد شوید." }, 401);

    const { data: platformAdmin, error: platformAdminError } = await admin
      .from("platform_admins")
      .select("auth_user_id")
      .eq("auth_user_id", auth.user.id)
      .maybeSingle();
    if (platformAdminError || !platformAdmin) {
      return reply({ message: "این حساب دسترسی مدیریت کل فراهوش را ندارد." }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const action = clean(body?.action, 40);

    if (action === "overview") {
      let [schoolsResult, subscriptionsResult, plansResult, membershipsResult, auditResult, classroomFlagResult] = await Promise.all([
        admin.from("schools")
          .select("id,name,slug,school_code,status,online_class_enabled,owner_auth_user_id,created_at,updated_at")
          .order("created_at", { ascending: false }).limit(500),
        admin.from("school_subscriptions")
          .select("id,school_id,plan_id,status,starts_at,ends_at,grace_days,student_min,student_limit,notes,created_at")
          .order("created_at", { ascending: false }).limit(2000),
        admin.from("subscription_plans")
          .select("id,plan_code,name,duration_months,student_min,student_limit,is_active")
          .order("duration_months", { ascending: true }).order("student_limit", { ascending: true }),
        admin.from("school_memberships")
          .select("school_id,auth_user_id,role,is_active").eq("is_active", true).limit(10000),
        admin.from("platform_audit_logs")
          .select("id,actor_auth_user_id,action,school_id,details,created_at")
          .order("created_at", { ascending: false }).limit(50),
        admin.from("platform_feature_flags")
          .select("enabled").eq("flag_key", "classroom_online_enabled").maybeSingle(),
      ]);
      // GitHub Pages may publish before the separately authorized Supabase migration.
      // Keep the platform dashboard readable during that deployment window.
      let schools: any[] = (schoolsResult.data ?? []) as any[];
      let schoolsReadError: any = schoolsResult.error;
      if (schoolsResult.error && /online_class_enabled|42703|PGRST204/i.test(
        [schoolsResult.error.message, schoolsResult.error.code, schoolsResult.error.details].filter(Boolean).join(" ")
      )) {
        const legacySchoolsResult = await admin.from("schools")
          .select("id,name,slug,school_code,status,owner_auth_user_id,created_at,updated_at")
          .order("created_at", { ascending: false }).limit(500);
        if (legacySchoolsResult.error) return reply({ message: "دریافت فهرست مدارس ناموفق بود." }, 500);
        schools = (legacySchoolsResult.data ?? []) as any[];
        schoolsReadError = null;
      }

      const failed = [schoolsReadError, subscriptionsResult.error, plansResult.error, membershipsResult.error, auditResult.error, classroomFlagResult.error].find(Boolean);
      if (failed) return reply({ message: "دریافت اطلاعات مدیریت کل ناموفق بود." }, 500);

      const plans = plansResult.data ?? [];
      const subscriptions = subscriptionsResult.data ?? [];
      const memberships = membershipsResult.data ?? [];
      const schoolStats = new Map<string, { active_members: number; roles: Record<string, number> }>();
      for (const member of memberships) {
        const current = schoolStats.get(member.school_id) ?? { active_members: 0, roles: {} };
        current.active_members += 1;
        current.roles[member.role] = (current.roles[member.role] ?? 0) + 1;
        schoolStats.set(member.school_id, current);
      }
      const latestSubscriptions = new Map<string, typeof subscriptions[number]>();
      for (const subscription of subscriptions) {
        if (!latestSubscriptions.has(subscription.school_id)) latestSubscriptions.set(subscription.school_id, subscription);
      }
      return reply({
        success: true,
        metrics: {
          schools_total: schools.length,
          schools_active: schools.filter(x => x.status === "active").length,
          schools_suspended: schools.filter(x => x.status === "suspended").length,
          active_memberships: memberships.length,
        },
        schools: schools.map(school => {
          const subscription = latestSubscriptions.get(school.id) ?? null;
          const schoolClassroomEnabled = typeof school.online_class_enabled === "boolean"
            ? school.online_class_enabled
            : (subscription && subscription.plan_id == null ? false : classroomFlagResult.data?.enabled === true);
          return {
            ...school,
            online_class_enabled: schoolClassroomEnabled,
            active_members: schoolStats.get(school.id)?.active_members ?? 0,
            roles: schoolStats.get(school.id)?.roles ?? {},
            subscription,
          };
        }),
        plans,
        audit: auditResult.data ?? [],
        classroom_service_enabled: classroomFlagResult.data?.enabled === true,
      });
    }

    if (action === "set_classroom_service") {
      if (typeof body?.enabled !== "boolean") return reply({ message: "وضعیت سرویس معتبر نیست." }, 400);
      const { data, error } = await userClient.rpc("frahoosh_platform_set_classroom_service_enabled", {
        p_enabled: body.enabled,
      });
      if (error) return reply({ message: error.message || "تغییر وضعیت کلاس آنلاین انجام نشد." }, 400);
      let disconnectedRooms = 0;
      let disconnectFailures = 0;
      if (body.enabled === false) {
        const [classMeetings, adHocMeetings] = await Promise.all([
          admin.from("classroom_realtime_meetings").select("cloudflare_meeting_id").limit(5000),
          admin.from("classroom_ad_hoc_meetings").select("id,cloudflare_meeting_id")
            .eq("status", "active").limit(5000),
        ]);
        if (classMeetings.error || adHocMeetings.error) {
          console.error("classroom shutdown registry lookup failed", classMeetings.error?.message, adHocMeetings.error?.message);
          return reply({
            success: true, classroom_service_enabled: false,
            warning: "سرویس جدید غیرفعال شد، اما فهرست اتاق‌های فعال برای قطع اتصال کامل دریافت نشد.",
          });
        }
        const rooms = [...new Set([
          ...(classMeetings.data ?? []).map((row: any) => clean(row.cloudflare_meeting_id, 200)),
          ...(adHocMeetings.data ?? []).map((row: any) => clean(row.cloudflare_meeting_id, 200)),
        ].filter((name: string) => name.startsWith("frahoosh-")))];
        const results = await Promise.allSettled(rooms.map((room: string) => deleteLiveKitRoom(room)));
        disconnectedRooms = results.filter(result => result.status === "fulfilled").length;
        disconnectFailures = results.length - disconnectedRooms;
        const { error: endMeetingsError } = await admin.from("classroom_ad_hoc_meetings")
          .update({ status: "ended", ended_at: new Date().toISOString() }).eq("status", "active");
        if (endMeetingsError) {
          console.error("classroom ad-hoc shutdown update failed", endMeetingsError.message);
          disconnectFailures++;
        }
      }
      return reply({
        success: true,
        classroom_service_enabled: data?.enabled === true,
        disconnected_rooms: disconnectedRooms,
        disconnect_failures: disconnectFailures,
        warning: disconnectFailures
          ? "سرویس غیرفعال شد، اما قطع اتصال تعدادی از اتاق‌های قبلی تأیید نشد."
          : null,
      });
    }

    if (action === "set_school_classroom") {
      const schoolId = clean(body?.school_id, 80);
      if (!schoolId || typeof body?.enabled !== "boolean") {
        return reply({ message: "مدرسه یا وضعیت کلاس آنلاین معتبر نیست." }, 400);
      }
      const { data, error } = await userClient.rpc("frahoosh_platform_set_school_classroom_enabled", {
        p_school_id: schoolId,
        p_enabled: body.enabled,
      });
      if (error) return reply({ message: error.message || "تغییر وضعیت کلاس آنلاین مدرسه انجام نشد." }, 400);
      return reply({ success: true, school_classroom_enabled: data?.enabled === true, school_id: schoolId });
    }

    if (action === "create_demo_school") {
      const name = clean(body?.name, 180);
      const slug = clean(body?.slug, 80).toLowerCase();
      const schoolCode = clean(body?.school_code, 40).toUpperCase();
      if (!name || !slug || !schoolCode) {
        return reply({ message: "نام مدرسه، شناسه لاتین و کد مدرسه را کامل وارد کنید." }, 400);
      }
      const { data, error } = await userClient.rpc("frahoosh_platform_create_demo_school", {
        p_name: name, p_slug: slug, p_school_code: schoolCode,
      });
      if (error) return reply({ message: error.message || "ایجاد مدرسه آزمایشی انجام نشد." }, 400);
      return reply({ success: true, result: data }, 201);
    }

    if (action === "create_school") {
      const name = clean(body?.name, 180);
      const slug = clean(body?.slug, 80).toLowerCase();
      const schoolCode = clean(body?.school_code, 40).toUpperCase();
      const planId = clean(body?.plan_id, 80);
      const graceDays = Number.isInteger(body?.grace_days) ? body.grace_days : 7;
      if (!name || !slug || !schoolCode || !planId) {
        return reply({ message: "نام مدرسه، شناسه لاتین، کد مدرسه و طرح اشتراک الزامی است." }, 400);
      }
      const { data, error } = await userClient.rpc("frahoosh_platform_create_school", {
        p_name: name,
        p_slug: slug,
        p_school_code: schoolCode,
        p_plan_id: planId,
        p_grace_days: graceDays,
      });
      if (error) {
        console.error("platform create school failed", error.message);
        return reply({ message: error.message || "ثبت مدرسه انجام نشد." }, 400);
      }
      return reply({ success: true, result: data }, 201);
    }

    if (action === "set_school_status") {
      const schoolId = clean(body?.school_id, 80);
      const status = clean(body?.status, 20);
      if (!schoolId || !["active", "suspended", "archived"].includes(status)) {
        return reply({ message: "مدرسه یا وضعیت انتخاب‌شده معتبر نیست." }, 400);
      }
      const { data, error } = await userClient.rpc("frahoosh_platform_set_school_status", {
        p_school_id: schoolId,
        p_status: status,
      });
      if (error) {
        console.error("platform status update failed", error.message);
        return reply({ message: error.message || "تغییر وضعیت مدرسه انجام نشد." }, 400);
      }
      return reply({ success: true, school: data });
    }

    if (action === "set_subscription") {
      const schoolId = clean(body?.school_id, 80);
      const planId = clean(body?.plan_id, 80);
      const status = clean(body?.status || "active", 20);
      const graceDays = Number.isInteger(body?.grace_days) ? body.grace_days : 7;
      if (!schoolId || !planId) return reply({ message: "مدرسه و طرح اشتراک را انتخاب کنید." }, 400);
      const { data, error } = await userClient.rpc("frahoosh_platform_set_subscription", {
        p_school_id: schoolId,
        p_plan_id: planId,
        p_status: status,
        p_grace_days: graceDays,
      });
      if (error) {
        console.error("platform subscription update failed", error.message);
        return reply({ message: error.message || "ثبت اشتراک انجام نشد." }, 400);
      }
      return reply({ success: true, subscription: data });
    }

    if (action === "reset_school_manager_password") {
      const schoolId = clean(body?.school_id, 80);
      const username = clean(body?.username, 40);
      const temporaryPassword = String(body?.temporary_password ?? "");
      const phoneBootstrapSchools = new Set(["1b0a7f30-ae07-4c0e-8833-721b8d4cdf18", "af729acc-d94b-4359-b072-06e91c4780a5"]);
      const allowPhoneBootstrap = phoneBootstrapSchools.has(schoolId) && /^09\d{9}$/.test(username) && temporaryPassword === username;
      if (!schoolId || !/^[A-Za-z0-9._-]{4,40}$/.test(username) ||
          temporaryPassword.length < 10 || temporaryPassword.length > 128 ||
          (temporaryPassword === username && !allowPhoneBootstrap)) {
        return reply({ message: "مدرسه، نام کاربری یا رمز موقت معتبر نیست." }, 400);
      }
      const { data: school, error: schoolError } = await admin.from("schools")
        .select("id,name,status,owner_auth_user_id").eq("id", schoolId).maybeSingle();
      if (schoolError) return reply({ message: "بررسی مدرسه انجام نشد." }, 500);
      if (!school || school.status !== "active" || !school.owner_auth_user_id) {
        return reply({ message: "مدرسه فعال یا مدیر اصلی معتبر پیدا نشد." }, 404);
      }
      const { data: accounts, error: accountError } = await admin.from("account_settings")
        .select("auth_user_id,username,tenant_school_id,role")
        .eq("tenant_school_id", schoolId).eq("username", username).eq("role", "manager").limit(2);
      if (accountError) return reply({ message: "بررسی حساب مدیر انجام نشد." }, 500);
      if (!accounts || accounts.length !== 1 || accounts[0].auth_user_id !== school.owner_auth_user_id) {
        return reply({ message: "نام کاربری به مدیر اصلی همین مدرسه متصل نیست." }, 404);
      }
      const managerUserId = accounts[0].auth_user_id;
      const { data: membership, error: membershipError } = await admin.from("school_memberships")
        .select("id").eq("school_id", schoolId).eq("auth_user_id", managerUserId)
        .eq("role", "manager").eq("is_active", true).maybeSingle();
      if (membershipError) return reply({ message: "بررسی عضویت مدیر انجام نشد." }, 500);
      if (!membership) return reply({ message: "عضویت فعال مدیر در این مدرسه تأیید نشد." }, 409);
      const { data: target, error: targetError } = await admin.auth.admin.getUserById(managerUserId);
      if (targetError || !target.user) return reply({ message: "حساب احراز هویت مدیر پیدا نشد." }, 404);
      const nextAppMetadata = {
        ...(target.user.app_metadata ?? {}),
        role: "manager",
        school_id: schoolId,
        must_change_password: false,
        password_reset_at: new Date().toISOString(),
        password_reset_by: auth.user.id,
      };
      const { error: updateError } = await admin.auth.admin.updateUserById(managerUserId, {
        password: temporaryPassword,
        app_metadata: nextAppMetadata,
      });
      if (updateError) {
        console.error("platform manager password reset failed", JSON.stringify({ code: updateError.code ?? null, message: updateError.message ?? null }));
        return reply({ message: "ثبت رمز موقت مدیر انجام نشد." }, 500);
      }
      const { error: auditError } = await admin.from("platform_audit_logs").insert({
        actor_auth_user_id: auth.user.id,
        action: "manager.password_reset",
        school_id: schoolId,
        details: { username, forced_password_change: true },
      });
      if (auditError) console.error("manager password reset audit insert failed", auditError.message);
      return reply({
        success: true,
        forced_password_change: true,
        audit_recorded: !auditError,
        message: "رمز موقت مدیر بازنشانی شد؛ تغییر رمز در ورود بعدی اجباری است.",
      });
    }

    if (action === "invite_school_manager") {
      const schoolId = clean(body?.school_id, 80);
      const username = clean(body?.username, 40);
      const displayName = clean(body?.display_name, 120);
      const initialPassword = String(body?.initial_password ?? "");
      let phone = normalizeDigits(clean(body?.phone, 20)).replace(/\D/g, "");
      const nationalCode = normalizeDigits(clean(body?.national_code, 20)).replace(/\D/g, "");
      if (phone.startsWith("0098") && phone.length === 14) phone = "0" + phone.slice(4);
      else if (phone.startsWith("98") && phone.length === 12) phone = "0" + phone.slice(2);
      else if (phone.startsWith("9") && phone.length === 10) phone = "0" + phone;
      const origin = req.headers.get("origin") ?? "";
      const allowedOrigins = new Set(["https://frahoosh.ir", "https://www.frahoosh.ir", "https://mard7946-dev.github.io"]);
      if (origin && !allowedOrigins.has(origin)) return reply({ message: "مبدأ درخواست مدیریت تأیید نشده است." }, 403);
      if (!schoolId || !/^[A-Za-z0-9._-]{4,40}$/.test(username) || displayName.length < 3 || initialPassword.length < 10 || initialPassword.length > 128) {
        return reply({ message: "مدرسه، نام مدیر، نام کاربری و رمز اولیه معتبر را وارد کنید؛ رمز باید حداقل ۱۰ نویسه باشد." }, 400);
      }
      if (initialPassword === username) return reply({ message: "رمز اولیه نباید با نام کاربری یکسان باشد." }, 400);
      if (phone && !/^09\d{9}$/.test(phone)) return reply({ message: "شماره همراه باید با قالب 09123456789 وارد شود." }, 400);
      if (nationalCode && !/^\d{10}$/.test(nationalCode)) return reply({ message: "کد ملی باید ۱۰ رقم باشد." }, 400);
      const { data: school, error: schoolError } = await admin.from("schools").select("id,name,status,owner_auth_user_id").eq("id", schoolId).maybeSingle();
      if (schoolError || !school) return reply({ message: "مدرسه انتخاب‌شده پیدا نشد." }, 404);
      if (school.status !== "active") return reply({ message: "ابتدا وضعیت مدرسه را فعال کنید." }, 409);
      const replaceExistingManager = schoolId === "7d1bf3f2-1e04-4075-8e2a-1816f4ec8a5b";
      if (replaceExistingManager && school.owner_auth_user_id !== "0717bcdc-8adb-41a7-8990-4dec91e6b10f") {
        return reply({ message: "مالک فعلی مدرسه با وضعیت مورد انتظار مطابقت ندارد؛ عملیات متوقف شد." }, 409);
      }
      if (!replaceExistingManager && school.owner_auth_user_id) {
        return reply({ message: "برای این مدرسه قبلاً مدیر اصلی ثبت شده است." }, 409);
      }
      const { data: existingUsername, error: usernameError } = await admin.from("account_settings").select("username").eq("username", username).maybeSingle();
      if (usernameError) return reply({ message: "بررسی نام کاربری ناموفق بود." }, 500);
      if (existingUsername) return reply({ message: "این نام کاربری قبلاً استفاده شده است." }, 409);
      // Reserved .invalid address satisfies Supabase Auth identity requirements without a real mailbox.
      const internalEmail = "manager+" + crypto.randomUUID() + "@frahoosh.invalid";
      const { data: created, error: createError } = await admin.auth.admin.createUser({
        email: internalEmail, password: initialPassword, email_confirm: true,
        app_metadata: { role: "manager", must_change_password: false, school_id: schoolId },
        user_metadata: { display_name: displayName, username, school_id: schoolId },
      });
      if (createError || !created.user) {
        console.error("platform manager account creation failed", createError?.message ?? "missing user");
        return reply({ message: "ساخت حساب مدیر ناموفق بود؛ تنظیمات احراز هویت را بررسی کنید." }, 400);
      }
      const rpcName = replaceExistingManager
        ? "frahoosh_platform_replace_shahid_ghadir_manager"
        : "frahoosh_platform_attach_school_manager";
      const { data: attached, error: attachError } = await admin.rpc(rpcName, {
        p_school_id: schoolId, p_auth_user_id: created.user.id, p_username: username,
        p_display_name: displayName, p_email: internalEmail, p_phone: phone || null,
        p_national_code: nationalCode || null, p_actor_auth_user_id: auth.user.id,
      });
      if (attachError) {
        const { error: cleanupError } = await admin.auth.admin.deleteUser(created.user.id);
        console.error("platform manager attachment failed", JSON.stringify({ code: attachError.code ?? null, cleanup_failed: Boolean(cleanupError) }));
        return reply({ message: "حساب ایجاد شد اما اتصال به مدرسه کامل نشد؛ حساب موقت پاک‌سازی شد." }, 500);
      }
      return reply({ success: true, message: "حساب مدیر ساخته شد؛ تغییر رمز در نخستین ورود اجباری است.", manager: attached }, 201);
    }

    return reply({ message: "عملیات درخواستی شناخته نشد." }, 400);
  } catch (error) {
    console.error("platform-management failed", String(error));
    return reply({ message: "ارتباط با مدیریت کل فراهوش برقرار نشد." }, 500);
  }
});
