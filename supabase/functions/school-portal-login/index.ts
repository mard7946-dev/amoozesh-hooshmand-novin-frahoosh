import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (value: unknown) =>
  String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const normalizeSchoolCode = (value: unknown) => String(value ?? "").normalize("NFKC")
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/[‐‑‒–—−]/g, "-")
  .replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
  .toUpperCase();
const normalize = (value: unknown) => clean(value)
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/ي/g, "ی")
  .replace(/ك/g, "ک")
  .toLowerCase();
const normalizeNationalCode = (value: unknown) => normalize(value).replace(/\D/g, "");

async function findActiveSchool(admin: any, schoolCode: string) {
  const exact = await admin.from("schools").select("id,name,school_code,status")
    .eq("school_code", schoolCode).limit(2);
  if (exact.error) return { school: null, error: exact.error, ambiguous: false };
  if ((exact.data ?? []).length === 1) return { school: exact.data[0], error: null, ambiguous: false };
  if ((exact.data ?? []).length > 1) return { school: null, error: null, ambiguous: true };
  const active = await admin.from("schools").select("id,name,school_code,status")
    .eq("status", "active").limit(500);
  if (active.error) return { school: null, error: active.error, ambiguous: false };
  const matches = (active.data ?? []).filter((row: { school_code?: string | null }) =>
    normalizeSchoolCode(row.school_code) === schoolCode);
  return { school: matches.length === 1 ? matches[0] : null, error: null, ambiguous: matches.length > 1 };
}

function roleAllowed(actual: string, expected: string) {
  const a = normalize(actual), e = normalize(expected);
  const manager = ["manager", "مدیر", "مدیر مدرسه"];
  const teacher = ["teacher", "دبیر", "معلم"];
  const student = ["student", "دانش آموز", "دانش‌آموز"];
  const parent = ["parent", "guardian", "ولی", "والد", "والدین", "سرپرست"];
  const counselor = ["counselor", "advisor", "cultural", "مشاور", "مشاوره", "پرورشی"];
  const deputy = ["executive", "educational", "deputy", "executive_deputy", "educational_deputy", "pastoral_deputy", "cultural", "معاون اجرایی", "معاون آموزشی", "معاون پرورشی", "معاونت"];
  if (e === "manager") return manager.includes(a);
  if (e === "deputy") return deputy.includes(a);
  if (e === "teacher") return teacher.includes(a);
  if (e === "student") return student.includes(a);
  if (e === "parent") return parent.includes(a);
  if (e === "counselor") return counselor.includes(a);
  return false;
}

function getServiceKey(): string {
  let key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const bundleRaw = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (!bundleRaw) return key;
  try {
    const bundle = JSON.parse(bundleRaw);
    const candidate = typeof bundle === "string"
      ? bundle
      : bundle.default ?? bundle.service_role ?? bundle.serviceRole ?? bundle.service_role_key;
    if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
  } catch {
    if (bundleRaw.startsWith("sb_secret_") || bundleRaw.startsWith("eyJ")) key = bundleRaw;
  }
  return key;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);

  const body = await req.json().catch(() => ({}));
  const username = clean(body?.username);
  const password = String(body?.password ?? "");
  const expectedRole = clean(body?.role);
  const schoolCode = normalizeSchoolCode(body?.school_code);
  const action = clean(body?.action);

  if (!username || !password || !schoolCode ||
      !["manager", "deputy", "teacher", "student", "parent", "counselor"].includes(expectedRole)) {
    return reply({ message: "کد مدرسه، نام کاربری، رمز عبور و نقش را کامل وارد کنید." }, 400);
  }
  if (!/^[A-Z0-9-]{3,40}$/.test(schoolCode)) {
    return reply({ message: "کد مدرسه معتبر نیست." }, 400);
  }

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "").trim();
  const serviceKey = getServiceKey();
  if (!url || !anonKey || !serviceKey) {
    return reply({ message: "سرویس احراز هویت موقتاً در دسترس نیست." }, 503);
  }

  try {
    const loginResponse = await fetch(url + "/functions/v1/login-by-username", {
      method: "POST",
      headers: { "Content-Type": "application/json", "apikey": anonKey },
      body: JSON.stringify({ username, password, role: expectedRole, school_code: schoolCode, action, new_password: body?.new_password }),
    });
    const login = await loginResponse.json().catch(() => ({}));
    if (loginResponse.status === 428 && login.must_change_password) {
      return reply({ must_change_password: true, message: login.message || "برای نخستین ورود، ابتدا باید رمز عبور اولیه را تغییر دهید." }, 428);
    }
    if (loginResponse.ok && login.password_changed === true && ["change_parent_initial_password", "change_student_initial_password", "change_manager_initial_password", "change_counselor_initial_password", "change_teacher_initial_password", "change_deputy_initial_password"].includes(action)) {
      return reply({ password_changed: true, message: login.message || "رمز عبور با موفقیت تغییر کرد." });
    }
    if (!loginResponse.ok || !login.session?.access_token || !login.user?.id) {
      return reply({ message: login.message || "نام کاربری یا رمز عبور صحیح نیست." }, 401);
    }

    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const schoolLookup = await findActiveSchool(admin, schoolCode);
    const school = schoolLookup.school;
    if (schoolLookup.error) {
      console.error("school portal school lookup failed", schoolLookup.error.code);
      return reply({ message: "بررسی کد مدرسه انجام نشد؛ دوباره تلاش کنید." }, 503);
    }
    if (schoolLookup.ambiguous) {
      console.error("school portal school code is ambiguous");
      return reply({ message: "کد مدرسه در سامانه نیازمند بررسی مدیر است؛ با پشتیبانی تماس بگیرید." }, 409);
    }
    if (!school || school.status !== "active") {
      return reply({ message: "کد مدرسه معتبر یا فعال نیست؛ آن را بررسی کنید." }, 403);
    }

    // An auth user may have more than one profile (or school membership).
    // Resolve the profile inside the school selected on this login attempt.
    const { data: profiles, error: profileError } = await admin.from("account_settings")
      .select("username,national_code,display_name,role,auth_user_id,tenant_school_id")
      .eq("auth_user_id", login.user.id)
      .eq("tenant_school_id", school.id)
      .limit(20);

    if (profileError || !profiles?.length) {
      console.error("school portal profile lookup failed", JSON.stringify({
        code: profileError?.code ?? null,
        message: profileError?.message ?? null,
      }));
      return reply({ message: "کد مدرسه با پرونده حساب کاربری مطابقت ندارد یا حساب در این مدرسه ثبت نشده است." }, 403);
    }
    const profile = profiles.find((row: any) => roleAllowed(row.role, expectedRole));
    if (!profile) {
      console.warn("school portal role profile not found", JSON.stringify({ requestedRole: expectedRole, profileCount: profiles.length }));
      return reply({ message: "برای این نقش در مدرسه انتخاب‌شده پرونده فعالی پیدا نشد؛ نقش و کد مدرسه را بررسی کنید." }, 403);
    }
    const { data: memberships, error: membershipError } = await admin.from("school_memberships")
      .select("role").eq("school_id", school.id).eq("auth_user_id", login.user.id).eq("is_active", true);
    if (membershipError) {
      console.error("school portal membership lookup failed", membershipError.message);
      return reply({ message: "بررسی سمت‌های فعال حساب انجام نشد؛ کمی بعد دوباره تلاش کنید." }, 503);
    }
    if (!memberships?.length) {
      return reply({ message: "عضویت فعال این حساب در مدرسه تأیید نشد." }, 403);
    }
    const membershipRoles = new Set((memberships ?? []).map((item: any) => normalize(item.role)));
    if (!roleAllowed(profile.role, expectedRole) ||
        ![...membershipRoles].some(role => roleAllowed(role, expectedRole))) {
      return reply({ message: "این حساب مجوز ورود به بخش انتخاب‌شده را ندارد." }, 403);
    }
    const availableRoles: string[] = [];
    if (roleAllowed(profile.role, "deputy") ||
        [...membershipRoles].some(role => roleAllowed(role, "deputy"))) availableRoles.push("deputy");
    if (roleAllowed(profile.role, "teacher") ||
        [...membershipRoles].some(role => roleAllowed(role, "teacher"))) availableRoles.push("teacher");



    const { data: subscriptions, error: subscriptionError } = await admin.from("school_subscriptions")
      .select("status,starts_at,ends_at,grace_days")
      .eq("school_id", school.id)
      .in("status", ["active", "past_due"])
      .limit(100);

    if (subscriptionError) {
      console.error("school subscription lookup failed", subscriptionError.message);
      return reply({ message: "بررسی وضعیت اشتراک مدرسه انجام نشد؛ کمی بعد دوباره تلاش کنید." }, 503);
    }
    const now = Date.now();
    const hasActiveSubscription = (subscriptions ?? []).some(subscription => {
      const startsAt = Date.parse(subscription.starts_at);
      const endsAt = Date.parse(subscription.ends_at);
      const graceMs = Math.max(0, Number(subscription.grace_days) || 0) * 86400000;
      return Number.isFinite(startsAt) && Number.isFinite(endsAt) &&
        now >= startsAt && now <= endsAt + graceMs;
    });
    if (!hasActiveSubscription) {
      return reply({ message: "اشتراک این مدرسه فعال نیست؛ برای تمدید با پشتیبانی فراهوش تماس بگیرید." }, 403);
    }

    const { data: authUserResult, error: authUserError } = await admin.auth.admin.getUserById(login.user.id);
    if (authUserError || !authUserResult.user) {
      console.error("school portal auth metadata lookup failed", authUserError?.message ?? "missing user");
      return reply({ message: "وضعیت امنیتی حساب بررسی نشد؛ دوباره تلاش کنید." }, 503);
    }
    const mustChangeParentPassword = authUserResult.user.app_metadata?.must_change_password === true;

    if (action === "change_parent_initial_password") {
      if (expectedRole !== "parent" || !roleAllowed(profile.role, "parent") || !membershipRoles.has("parent")) {
        return reply({ message: "این عملیات فقط برای حساب ولی مجاز است." }, 403);
      }
      if (!mustChangeParentPassword) {
        return reply({ message: "برای این حساب تغییر رمز اولیه اجباری ثبت نشده است؛ از ورود عادی استفاده کنید." }, 409);
      }
      const newPassword = String(body?.new_password ?? "");
      if (newPassword.length < 10 || newPassword.length > 128 || newPassword === username) {
        return reply({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با کد ملی یکسان نباشد." }, 400);
      }
      const nextAppMetadata = {
        ...(authUserResult.user.app_metadata ?? {}),
        must_change_password: false,
        password_changed_at: new Date().toISOString(),
      };
      const { error: passwordUpdateError } = await admin.auth.admin.updateUserById(login.user.id, {
        password: newPassword,
        app_metadata: nextAppMetadata,
      });
      if (passwordUpdateError) {
        console.error("parent initial password update failed", passwordUpdateError.message);
        return reply({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500);
      }
      return reply({ password_changed: true, message: "رمز عبور با موفقیت تغییر کرد. اکنون با رمز جدید وارد شوید." });
    }

    // Parent first-login reset is optional, like student and teacher accounts.
    // The marker is cleared below only after valid password, role, school,
    // active membership, subscription and profile checks have succeeded.

    let className = "";
    if (expectedRole === "student") {
      const { data: exactStudents, error: exactStudentError } = await admin.from("students")
        .select("class_name,national_code")
        .eq("tenant_school_id", school.id)
        .eq("national_code", profile.national_code)
        .limit(2);
      if (exactStudentError) {
        console.error("school portal student lookup failed", JSON.stringify({
          code: exactStudentError.code ?? null, message: exactStudentError.message ?? null,
        }));
        return reply({ message: "بررسی پرونده دانش‌آموز انجام نشد؛ دوباره تلاش کنید." }, 503);
      }
      let studentMatches = exactStudents ?? [];
      if (!studentMatches.length && normalizeNationalCode(profile.national_code)) {
        const { data: schoolStudents, error: schoolStudentsError } = await admin.from("students")
          .select("class_name,national_code")
          .eq("tenant_school_id", school.id)
          .limit(5000);
        if (schoolStudentsError) {
          console.error("school portal normalized student lookup failed", JSON.stringify({
            code: schoolStudentsError.code ?? null, message: schoolStudentsError.message ?? null,
          }));
          return reply({ message: "بررسی پرونده دانش‌آموز انجام نشد؛ دوباره تلاش کنید." }, 503);
        }
        studentMatches = (schoolStudents ?? []).filter((row: any) =>
          normalizeNationalCode(row.national_code) === normalizeNationalCode(profile.national_code));
      }
      const student = studentMatches.length === 1 ? studentMatches[0] : null;
      if (!student?.class_name) {
        console.error("school portal student lookup did not resolve one class record", JSON.stringify({
          matchCount: studentMatches.length, hasNationalCode: Boolean(normalizeNationalCode(profile.national_code)),
        }));
        return reply({ message: "پرونده یا کلاس ثبت‌شده برای این دانش‌آموز در مدرسه انتخاب‌شده پیدا نشد؛ اطلاعات پرونده را با مدرسه بررسی کنید." }, 403);
      }
      className = clean(student.class_name);
    }

    // The school-issued password is sufficient for student and parent entry.
    // Clear legacy reset markers only after every portal authorization check,
    // including the selected school, active membership, subscription and
    // (for students) the unique class roster record, has succeeded.
    if (["student", "parent"].includes(expectedRole) &&
        authUserResult.user.app_metadata?.must_change_password === true) {
      const nextAppMetadata = {
        ...(authUserResult.user.app_metadata ?? {}),
        must_change_password: false,
        password_changed_at: new Date().toISOString(),
      };
      const { error: metadataError } = await admin.auth.admin.updateUserById(login.user.id, {
        app_metadata: nextAppMetadata,
      });
      if (metadataError) {
        console.error("student/parent first-login marker clear failed", JSON.stringify({
          role: expectedRole, code: metadataError.code ?? null,
        }));
        return reply({ message: "ورود تأیید شد، اما فعال‌سازی دسترسی حساب کامل نشد؛ دوباره تلاش کنید." }, 503);
      }
    }

    return reply({
      session: login.session,
      user: { id: login.user.id },
      profile: {
        username: clean(profile.username),
        display_name: clean(profile.display_name) || clean(profile.username),
        role: clean(profile.role),
        class_name: className,
        school_id: school.id,
        school_name: String(school.name ?? "").replace(/[\u200f\u202a-\u202e]/g, "").trim(),
        available_roles: availableRoles,
      },
    });
  } catch (error) {
    console.error("school-portal-login failed", String(error));
    return reply({ message: "ارتباط با سرویس ورود فراهوش برقرار نشد؛ کمی بعد دوباره تلاش کنید." }, 503);
  }
});
