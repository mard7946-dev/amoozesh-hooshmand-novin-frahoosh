import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown) => String(v ?? "").trim();
const managerRoles = ["manager", "مدیر", "مدیریت", "principal", "administrator", "admin"];
const assignableRoles = ["teacher", "student", "parent", "executive", "educational", "cultural", "advisor"];

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const bearer = req.headers.get("Authorization") ?? "";
  if (!bearer.startsWith("Bearer ")) return reply({ message: "ابتدا وارد سامانه شوید." }, 401);

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  let serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const bundleRaw = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (bundleRaw) {
    try {
      const parsed = JSON.parse(bundleRaw);
      const candidate = typeof parsed === "string" ? parsed : parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
      if (typeof candidate === "string" && candidate.trim()) serviceKey = candidate.trim();
    } catch (_) {
      if (bundleRaw.startsWith("sb_secret_") || bundleRaw.startsWith("eyJ")) serviceKey = bundleRaw;
    }
  }
  if (!url || !serviceKey) return reply({ message: "تنظیمات امن سرویس کامل نیست." }, 503);

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: auth, error: authError } = await admin.auth.getUser(bearer.slice(7));
  if (authError || !auth.user) return reply({ message: "نشست ورود معتبر نیست؛ دوباره وارد شوید." }, 401);
  const body = await req.json().catch(() => ({}));

  const { data: caller, error: callerError } = await admin.from("account_settings")
    .select("auth_user_id,role,tenant_school_id").eq("auth_user_id", auth.user.id).maybeSingle();
  if (callerError || !caller) return reply({ message: "حساب مدیریت پیدا نشد." }, 403);
  if (!managerRoles.includes(clean(caller.role).toLowerCase())) return reply({ message: "فقط مدیر سامانه اجازه مدیریت کاربران این مدرسه را دارد." }, 403);
  const schoolId = clean(body.school_id) || clean(caller.tenant_school_id);
  if (!schoolId) return reply({ message: "شناسه مدرسه برای حساب مدیر ثبت نشده است." }, 409);
  const { data: managerMembership, error: managerMembershipError } = await admin.from("school_memberships")
    .select("id").eq("auth_user_id", auth.user.id).eq("school_id", schoolId).eq("role", "manager").eq("is_active", true).maybeSingle();
  if (managerMembershipError || !managerMembership) return reply({ message: "عضویت فعال مدیر برای این مدرسه تأیید نشد." }, 403);

  const action = clean(body.action || "list");
  if (action === "create_counselor") {
    const displayName = clean(body.display_name);
    const username = clean(body.username).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const password = String(body.password ?? "");
    const phone = clean(body.phone).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))).replace(/\D/g, "");
    if (displayName.length < 3 || displayName.length > 120) return reply({ message: "نام و نام خانوادگی مشاور را کامل وارد کنید." }, 400);
    if (!/^\d{8,12}$/.test(username)) return reply({ message: "نام کاربری مشاور باید عددی و بین ۸ تا ۱۲ رقم باشد." }, 400);
    if (password.length < 10 || password.length > 128 || password === username || !/[a-z]/.test(password) || !/[A-Z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) {
      return reply({ message: "رمز اولیه باید حداقل ۱۰ نویسه و شامل حرف کوچک، حرف بزرگ، عدد و نماد باشد." }, 400);
    }
    if (phone && !/^09\d{9}$/.test(phone)) return reply({ message: "شماره همراه باید با قالب 09123456789 وارد شود." }, 400);
    const { data: existing, error: existingError } = await admin.from("account_settings")
      .select("username").eq("username", username).limit(1);
    if (existingError) return reply({ message: "بررسی یکتایی نام کاربری انجام نشد." }, 500);
    if (existing?.length) return reply({ message: "این نام کاربری قبلاً در فراهوش ثبت شده است." }, 409);
    const email = username + "@advisor.frahoosh.invalid";
    const { data: authCreated, error: authCreateError } = await admin.auth.admin.createUser({
      email, password, email_confirm: true,
      user_metadata: { username, display_name: displayName, role: "advisor", tenant_school_id: schoolId },
      app_metadata: { must_change_password: false, password_reset_at: new Date().toISOString() },
    });
    if (authCreateError || !authCreated.user) {
      console.error("admin-manage-users create counselor auth failed", authCreateError?.message ?? "missing user");
      return reply({ message: "ساخت حساب ورود مشاور انجام نشد؛ نام کاربری و رمز را بررسی کنید." }, 400);
    }
    const authUserId = authCreated.user.id;
    try {
      const { error: accountError } = await admin.from("account_settings").insert({
        username, display_name: displayName, email, role: "advisor", auth_user_id: authUserId,
        phone: phone || null, tenant_school_id: schoolId, preferences: "{}",
      });
      if (accountError) throw accountError;
      const { data: membership, error: membershipReadError } = await admin.from("school_memberships")
        .select("id,is_active").eq("auth_user_id", authUserId).eq("school_id", schoolId).eq("role", "advisor").maybeSingle();
      if (membershipReadError) throw membershipReadError;
      if (membership) {
        if (!membership.is_active) {
          const { error } = await admin.from("school_memberships").update({ is_active: true, updated_at: new Date().toISOString() }).eq("id", membership.id);
          if (error) throw error;
        }
      } else {
        const { error } = await admin.from("school_memberships").insert({ auth_user_id: authUserId, school_id: schoolId, role: "advisor", is_active: true });
        if (error) throw error;
      }
      return reply({ success: true, username, role: "advisor", message: "حساب مشاور ایجاد شد؛ تغییر رمز در نخستین ورود اجباری است." }, 201);
    } catch (error) {
      await admin.from("school_memberships").delete().eq("auth_user_id", authUserId).eq("school_id", schoolId);
      await admin.from("account_settings").delete().eq("auth_user_id", authUserId).eq("tenant_school_id", schoolId);
      await admin.auth.admin.deleteUser(authUserId);
      console.error("admin-manage-users create counselor profile failed", String((error as any)?.code ?? "unknown"));
      return reply({ message: "ذخیره حساب مشاور در مدرسه انجام نشد؛ حساب ناقص پاک‌سازی شد." }, 500);
    }
  }
  if (action === "list") {
    const { data: accounts, error } = await admin.from("account_settings")
      .select("username,display_name,role,auth_user_id,national_code,phone,tenant_school_id")
      .eq("tenant_school_id", schoolId).order("display_name", { ascending: true }).limit(500);
    if (error) {
      console.error("admin-manage-users list failed", error.code);
      return reply({ message: "فهرست کاربران دریافت نشد." }, 500);
    }
    const ids = (accounts ?? []).map((x: { auth_user_id?: string | null }) => x.auth_user_id).filter(Boolean);
    let memberships: Array<{ auth_user_id: string; role: string; is_active: boolean }> = [];
    if (ids.length) {
      // Keep the membership lookup scoped to this school. Passing hundreds of
      // auth IDs through a PostgREST IN() URL creates a very large request and
      // can fail intermittently on mobile/edge paths. The accounts query above
      // is already school-scoped; filter the returned memberships by those IDs
      // locally without ever reading another school's memberships.
      const { data, error: membershipError } = await admin.from("school_memberships")
        .select("auth_user_id,role,is_active").eq("school_id", schoolId).limit(1000);
      if (membershipError) {
        console.error("admin-manage-users memberships failed", JSON.stringify({
          code: membershipError.code ?? null,
          message: membershipError.message ?? null,
          details: membershipError.details ?? null,
          hint: membershipError.hint ?? null,
        }));
        return reply({ message: "وضعیت عضویت کاربران دریافت نشد؛ دوباره تلاش کنید.", error_code: membershipError.code ?? null }, 500);
      }
      const accountIds = new Set(ids.map((id) => String(id)));
      memberships = (data ?? []).filter((membership) => accountIds.has(membership.auth_user_id));
    }
    const activeById = new Map(memberships.map((m) => [m.auth_user_id, m.is_active]));
    return reply({ users: (accounts ?? []).map((a: Record<string, unknown>) => ({
      username: a.username, display_name: a.display_name, role: a.role,
      auth_user_id: a.auth_user_id, national_code: a.national_code, phone: a.phone,
      is_active: a.auth_user_id ? (activeById.get(String(a.auth_user_id)) ?? false) : false,
    })) });
  }


  if (action === "save_teacher_profile" || action === "import_teacher_profiles") {
    const digits = (value: unknown) => clean(value)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const rows = action === "save_teacher_profile" ? [body] : Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length || rows.length > 1000) return reply({ message: "اطلاعات دبیر باید بین ۱ تا ۱۰۰۰ ردیف داشته باشد." }, 400);
    const results: Array<{ row: number; success: boolean; message?: string }> = [];
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i] && typeof rows[i] === "object" ? rows[i] as Record<string, unknown> : {};
      const get = (...keys: string[]) => {
        for (const key of keys) if (raw[key] !== undefined && clean(raw[key])) return clean(raw[key]);
        return "";
      };
      const roleValue = get("category", "role", "گروه", "نقش").toLowerCase();
      if (action === "import_teacher_profiles" && roleValue && !["teacher", "دبیر", "دبیران", "معلم"].includes(roleValue)) {
        results.push({ row: i + 2, success: false, message: "این بخش فقط برای ورود اطلاعات دبیران است." });
        continue;
      }
      const firstName = get("first_name", "نام");
      const lastName = get("last_name", "نام خانوادگی");
      const nationalCode = digits(get("national_code", "کد ملی")).replace(/\D/g, "");
      let phone = digits(get("phone", "mobile", "شماره تماس", "موبایل")).replace(/\D/g, "");
      if (phone.startsWith("0098") && phone.length === 14) phone = "0" + phone.slice(4);
      else if (phone.startsWith("98") && phone.length === 12) phone = "0" + phone.slice(2);
      else if (phone.startsWith("9") && phone.length === 10) phone = "0" + phone;
      if (!firstName || !lastName || !/^\d{10}$/.test(nationalCode)) {
        results.push({ row: action === "save_teacher_profile" ? 1 : i + 2, success: false, message: "نام، نام خانوادگی و کد ملی ۱۰ رقمی دبیر الزامی است." });
        continue;
      }
      if (phone && !/^09\d{9}$/.test(phone)) {
        results.push({ row: action === "save_teacher_profile" ? 1 : i + 2, success: false, message: "شماره همراه باید با قالب 09123456789 وارد شود." });
        continue;
      }
      try {
        const { data: matches, error: lookupError } = await admin.from("teachers")
          .select("id").eq("tenant_school_id", schoolId).eq("national_code", nationalCode).limit(2);
        if (lookupError) throw lookupError;
        if ((matches ?? []).length > 1) throw new Error("برای این کد ملی بیش از یک پرونده دبیر وجود دارد؛ ابتدا تکراری‌ها را بررسی کنید.");
        const teacherRow = {
          first_name: firstName, last_name: lastName, national_code: nationalCode,
          phone: phone || null, mobile: phone || null,
          email: get("email", "ایمیل") || null, subject: get("subject", "درس", "تخصص") || null,
          grades: get("grades", "پایه‌های تدریس", "پایه") || null,
          employee_code: digits(get("employee_code", "کد پرسنلی")) || null,
          father_name: get("father_name", "نام پدر") || null,
          religion: get("religion", "دین") || null, sect: get("sect", "مذهب") || null,
          description: get("description", "توضیحات") || null,
          tenant_school_id: schoolId,
        };
        const write = matches?.[0]
          ? await admin.from("teachers").update(teacherRow).eq("id", matches[0].id).eq("tenant_school_id", schoolId)
          : await admin.from("teachers").insert(teacherRow);
        if (write.error) throw write.error;
        results.push({ row: action === "save_teacher_profile" ? 1 : i + 2, success: true });
      } catch (error) {
        console.error("admin-manage-users teacher profile write failed", JSON.stringify({ row: i + 1, code: (error as any)?.code ?? null }));
        results.push({ row: action === "save_teacher_profile" ? 1 : i + 2, success: false, message: String((error as any)?.message ?? "ذخیره پرونده دبیر انجام نشد.") });
      }
    }
    const succeeded = results.filter(x => x.success).length;
    return reply({ success: true, total: results.length, succeeded, failed: results.length - succeeded, results,
      message: action === "save_teacher_profile" ? (succeeded ? "پرونده دبیر ذخیره شد." : "پرونده دبیر ذخیره نشد.") : "ورود اطلاعات دبیران پایان یافت." });
  }

  if (action === "archive_student" || action === "restore_student") {
    const studentId = clean(body.student_id);
    if (!studentId || studentId.length > 128) return reply({ message: "شناسه پرونده معتبر نیست." }, 400);
    const { data: existing, error: existingError } = await admin.from("students")
      .select("id,archived_at").eq("id", studentId).eq("tenant_school_id", schoolId).maybeSingle();
    if (existingError) return reply({ message: "بررسی پرونده برای تغییر وضعیت انجام نشد." }, 500);
    if (!existing) return reply({ message: "پرونده‌ای با این شناسه در مدرسه شما پیدا نشد." }, 404);
    let update: Record<string, unknown>;
    if (action === "restore_student") {
      update = { archived_at: null, exit_type: null, exit_date: null, destination_school: null, exit_note: null };
    } else {
      const exitType = clean(body.exit_type).slice(0, 20);
      const exitDate = clean(body.exit_date).slice(0, 10);
      const destinationSchool = clean(body.destination_school).slice(0, 160);
      const exitNote = clean(body.exit_note).slice(0, 500);
      if (!["transfer", "dropout"].includes(exitType)) return reply({ message: "علت خروج را انتقالی یا ترک تحصیل انتخاب کنید." }, 400);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(exitDate) || Number.isNaN(Date.parse(exitDate + "T12:00:00Z"))) {
        return reply({ message: "تاریخ خروج معتبر نیست." }, 400);
      }
      if (exitType === "transfer" && !destinationSchool) return reply({ message: "برای دانش‌آموز انتقالی، نام مدرسه مقصد را وارد کنید." }, 400);
      update = {
        archived_at: existing.archived_at || new Date().toISOString(),
        exit_type: exitType, exit_date: exitDate,
        destination_school: exitType === "transfer" ? destinationSchool : null,
        exit_note: exitNote || null,
      };
    }
    const { data, error } = await admin.from("students").update(update)
      .eq("id", studentId).eq("tenant_school_id", schoolId)
      .select("id,archived_at,exit_type,exit_date,destination_school").maybeSingle();
    if (error) { console.error("student archive update failed", error.code); return reply({ message: "تغییر وضعیت خروج پرونده انجام نشد." }, 500); }
    if (!data) return reply({ message: "پرونده در زمان ذخیره پیدا نشد؛ دوباره فهرست را بارگذاری کنید." }, 409);
    return reply({ success: true, student: data, message: action === "archive_student" ? (data.exit_type === "transfer" ? "خروج انتقالی ثبت و پرونده بایگانی شد." : "ترک تحصیل ثبت و پرونده بایگانی شد.") : "پرونده به فهرست فعال بازگردانده شد." });
  }

  if (action === "delete_student") {
    const studentId = clean(body.student_id);
    if (!studentId || studentId.length > 128) return reply({ message: "شناسه پرونده معتبر نیست." }, 400);
    const { data: student, error: studentError } = await admin.from("students")
      .select("id,national_code").eq("id", studentId).eq("tenant_school_id", schoolId).maybeSingle();
    if (studentError) { console.error("student delete lookup failed", studentError.code); return reply({ message: "بررسی پرونده برای حذف انجام نشد." }, 500); }
    if (!student) return reply({ message: "پرونده‌ای با این شناسه در مدرسه شما پیدا نشد." }, 404);
    const normalizeStudentIdentifier = (value: unknown) => {
      const digits = clean(value)
        .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
        .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
        .replace(/\\D/g, "");
      return digits.length === 9 ? "0" + digits : digits;
    };
    const nationalCode = normalizeStudentIdentifier(student.national_code);
    if (nationalCode) {
      // A student account may store the identifier in national_code OR username.
      // Match both fields after digit normalization so no linked login is orphaned.
      const { data: studentAccounts, error: accountError } = await admin.from("account_settings")
        .select("auth_user_id,national_code,username")
        .eq("tenant_school_id", schoolId).eq("role", "student").limit(5000);
      if (accountError) { console.error("student delete account check failed", accountError.code); return reply({ message: "بررسی حساب ورود دانش‌آموز انجام نشد؛ حذف متوقف شد." }, 500); }
      const hasLinkedAccount = (studentAccounts ?? []).some((account: any) =>
        [account.national_code, account.username].some(value =>
          normalizeStudentIdentifier(value) === nationalCode
        )
      );
      if (hasLinkedAccount) return reply({ message: "این دانش‌آموز حساب ورود متصل دارد. ابتدا حساب و ارتباط آن را به‌صورت امن تعیین تکلیف کنید؛ حذف دائمی انجام نشد." }, 409);
    }
    const { data: deletion, error: deletionError } = await admin.rpc("admin_delete_student_if_unreferenced", {
      p_student_id: studentId, p_school_id: schoolId,
    });
    if (deletionError) { console.error("student safe delete RPC failed", deletionError.code); return reply({ message: "بررسی سوابق وابسته یا حذف امن انجام نشد؛ پرونده بدون تغییر باقی ماند." }, 500); }
    if (!deletion?.ok) return reply({ message: deletion?.message || "برای حفظ سوابق تحصیلی، حذف دائمی این پرونده مجاز نیست. از بایگانی استفاده کنید." }, 409);
    return reply({ success: true, message: "پرونده بدون سابقه وابسته حذف شد." });
  }

  if (action === "list_profiles") {
    let studentQuery = admin.from("students").select("id,first_name,last_name,national_code,student_code,grade,class_name,phone,parent_phone,father_name,religion,sect,email,address,birth_date,archived_at,exit_type,exit_date,destination_school,exit_note").eq("tenant_school_id", schoolId);
    if (body.include_archived !== true) studentQuery = studentQuery.is("archived_at", null);
    const [studentsResult, teachersResult, staffResult, schedulesResult] = await Promise.all([
      studentQuery.order("last_name").limit(2000),
      admin.from("teachers").select("id,first_name,last_name,national_code,phone,mobile,email,subject,grades,employee_code,father_name,religion,sect,description").eq("tenant_school_id", schoolId).order("last_name").limit(1000),
      admin.from("staff").select("id,first_name,last_name,national_code,phone,role,employee_code,father_name,religion,sect,description,employment_status").eq("tenant_school_id", schoolId).order("last_name").limit(1000),
      admin.from("generated_weekly_schedule").select("id,teacher,subject,grade,class_name,weekday,bell,week_index").eq("tenant_school_id", schoolId).limit(5000),
    ]);
    const failed = [studentsResult, teachersResult, staffResult, schedulesResult].find((x) => x.error);
    if (failed) { console.error("admin-manage-users list_profiles query failed", JSON.stringify({code: failed.error?.code ?? null, message: failed.error?.message ?? null})); return reply({ message: "اطلاعات پرونده‌ها یا برنامه هفتگی دریافت نشد.", error_code: failed.error?.code ?? null }, 500); }
    const [accountsResult, teacherAssignmentsResult] = await Promise.all([
      admin.from("account_settings").select("display_name,username,national_code,role,phone,auth_user_id").eq("tenant_school_id", schoolId).limit(2000),
      admin.from("teacher_classes").select("id,teacher_id,subject,grade,class_name,active").eq("tenant_school_id", schoolId).eq("active", 1).limit(5000),
    ]);
    if (accountsResult.error) return reply({ message: "اطلاعات حساب کاربران دریافت نشد." }, 500);
    if (teacherAssignmentsResult.error) {
      console.error("admin-manage-users teacher assignments failed", teacherAssignmentsResult.error.code);
      return reply({ message: "ارتباط دبیران با کلاس‌ها و درس‌ها دریافت نشد." }, 500);
    }
    const accounts = accountsResult.data ?? [];
    const teacherRows = teachersResult.data ?? [];
    const normalizeDigits = (value: unknown) => clean(value)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/\D/g, "");
    const normalizeNationalCode = (value: unknown) => {
      const digits = normalizeDigits(value);
      return digits.length === 9 ? "0" + digits : digits;
    };
    const normalizePersonName = (value: unknown) => clean(value).normalize("NFKC")
      .replace(/[\s\u200c\u200f\u202a-\u202e]/g, "")
      .replace(/ي/g, "ی").replace(/ك/g, "ک").toLowerCase();
    const normalizePhone = (value: unknown) => {
      const digits = normalizeDigits(value);
      if (digits.startsWith("0098") && digits.length === 14) return "0" + digits.slice(4);
      if (digits.startsWith("98") && digits.length === 12) return "0" + digits.slice(2);
      if (digits.startsWith("9") && digits.length === 10) return "0" + digits;
      return digits;
    };
    const uniqueIndex = (rows: any[], keyOf: (row: any) => string) => {
      const index = new Map<string, any | null>();
      for (const row of rows) {
        const key = keyOf(row);
        if (!key) continue;
        index.set(key, index.has(key) ? null : row);
      }
      return index;
    };
    // Match accounts only within the same school AND role. Either the account's
    // national_code or username may contain the student's identifier; do not let
    // a stale/non-empty national_code hide a correct username.
    // Multiple accounts for one identifier remain ambiguous and are never linked.
    const accountByRoleAndIdentifier = new Map<string, any | null>();
    for (const account of accounts) {
      const accountRole = clean(account.role).toLowerCase();
      if (!["student", "teacher"].includes(accountRole) || !clean(account.auth_user_id)) continue;
      const identifiers = [...new Set([
        normalizeNationalCode(account.national_code),
        normalizeNationalCode(account.username),
      ].filter((value: string) => /^\d{10}$/.test(value)))];
      for (const identifier of identifiers) {
        const key = accountRole + ":" + identifier;
        accountByRoleAndIdentifier.set(key,
          accountByRoleAndIdentifier.has(key) ? null : account);
      }
    }
    const teacherAccounts = accounts.filter((a: any) => clean(a.role).toLowerCase() === "teacher");
    const accountByPhone = uniqueIndex(teacherAccounts, (a: any) => normalizePhone(a.phone));
    const assignmentsByTeacher = new Map<number, any[]>();
    for (const assignment of teacherAssignmentsResult.data ?? []) {
      const teacherId = Number(assignment.teacher_id);
      if (!Number.isFinite(teacherId)) continue;
      const current = assignmentsByTeacher.get(teacherId) ?? [];
      current.push({ id: assignment.id, subject: assignment.subject, grade: assignment.grade, class_name: assignment.class_name, active: assignment.active });
      assignmentsByTeacher.set(teacherId, current);
    }
    const profile = (row: any, category: string) => {
      const nationalCode = normalizeNationalCode(row.national_code);
      const role = category === "student" || category === "teacher" ? category : "";
      let account: any = null;
      if (nationalCode && role) {
        account = accountByRoleAndIdentifier.get(role + ":" + nationalCode) ?? null;
      }
      // A null index entry means duplicate accounts; never guess between them.
      if (!account && category === "teacher" && !nationalCode) {
        const phoneKeys = [...new Set([normalizePhone(row.phone), normalizePhone(row.mobile)].filter(Boolean))];
        const matchedPhoneKeys = phoneKeys.filter(key => accountByPhone.has(key));
        const phoneMatches = matchedPhoneKeys.map(key => accountByPhone.get(key)).filter(Boolean);
        if (matchedPhoneKeys.length === 1 && phoneMatches.length === 1) account = phoneMatches[0];
        if (!account) {
          const fullName = normalizePersonName([clean(row.first_name), clean(row.last_name)].filter(Boolean).join(" "));
          const lastName = normalizePersonName(row.last_name);
          const nameMatches = teacherAccounts.filter((candidate: any) => {
            const accountName = normalizePersonName(candidate.display_name);
            return accountName && (accountName === fullName || accountName === lastName);
          });
          const matchingTeacherCount = teacherRows.filter((candidate: any) => {
            const candidateFullName = normalizePersonName([clean(candidate.first_name), clean(candidate.last_name)].filter(Boolean).join(" "));
            return candidateFullName === fullName || (lastName && normalizePersonName(candidate.last_name) === lastName);
          }).length;
          if (nameMatches.length === 1 && matchingTeacherCount === 1) account = nameMatches[0];
        }
      }
      account = account ?? {};
      const base = { ...row, category, display_name: [clean(row.first_name), clean(row.last_name)].filter(Boolean).join(" ") || clean(account.display_name) || clean(account.username) || "بدون نام", username: account.username ?? "", auth_user_id: account.auth_user_id ?? null, account_role: account.role ?? "" };
      return category === "teacher" ? { ...base, assigned_classes: (assignmentsByTeacher.get(Number(row.id)) ?? []).sort((a, b) => String(a.grade).localeCompare(String(b.grade), "fa") || String(a.class_name).localeCompare(String(b.class_name), "fa") || String(a.subject).localeCompare(String(b.subject), "fa")) } : base;
    };
    return reply({ profiles: [
      ...(studentsResult.data ?? []).map((x: any) => profile(x, "student")),
      ...(teachersResult.data ?? []).map((x: any) => profile(x, "teacher")),
      ...(staffResult.data ?? []).map((x: any) => profile(x, ["executive","educational","cultural","advisor","deputy","معاون","معاون اجرایی","معاون آموزشی","معاون پرورشی"].includes(clean(x.role).toLowerCase()) ? "deputy" : "staff")),
    ], schedules: schedulesResult.data ?? [] });
  }


  if (action === "import_parents") {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length || rows.length > 1000) return reply({ message: "فایل اولیا باید بین ۱ تا ۱۰۰۰ ردیف داشته باشد." }, 400);
    const digits = (v: unknown) => clean(v).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const get = (raw: Record<string, unknown>, ...keys: string[]) => {
      for (const key of keys) if (raw[key] !== undefined && clean(raw[key])) return clean(raw[key]);
      return "";
    };
    const groups = new Map<string, { parentCode: string; parentName: string; phone: string; children: Array<{ code: string; row: number; name: string; relationship: string }> }>();
    const rowErrors: Array<{ row: number; success: false; message: string }> = [];
    for (let i = 0; i < rows.length; i++) {
      const raw = rows[i] && typeof rows[i] === "object" ? rows[i] as Record<string, unknown> : {};
      const parentCode = digits(get(raw, "parent_national_code", "کد ملی ولی", "کد ملی سرپرست"));
      const parentName = get(raw, "parent_name", "نام ولی", "نام و نام خانوادگی ولی");
      const phone = digits(get(raw, "parent_phone", "شماره تماس ولی", "تلفن ولی"));
      const childCode = digits(get(raw, "student_national_code", "کد ملی دانش‌آموز", "کد ملی فرزند"));
      const childName = [get(raw, "student_first_name", "نام دانش‌آموز", "نام فرزند"), get(raw, "student_last_name", "نام خانوادگی دانش‌آموز", "نام خانوادگی فرزند")].filter(Boolean).join(" ");
      const relationRaw = get(raw, "relationship_type", "relationship", "نسبت با دانش‌آموز", "نسبت", "نوع ولی").toLowerCase();
      const relationship = ["father", "پدر"].includes(relationRaw) ? "father"
        : ["mother", "مادر"].includes(relationRaw) ? "mother" : "guardian";
      if (!/^\d{10}$/.test(parentCode) || !parentName || !/^\d{10}$/.test(childCode)) {
        rowErrors.push({ row: i + 2, success: false, message: "کد ملی ۱۰ رقمی ولی، نام ولی و کد ملی ۱۰ رقمی دانش‌آموز الزامی است." });
        continue;
      }
      const current = groups.get(parentCode);
      if (current) {
        if (current.parentName !== parentName || current.phone !== phone) {
          rowErrors.push({ row: i + 2, success: false, message: "اطلاعات ولی با ردیف‌های دیگر همین کد ملی یکسان نیست." });
          continue;
        }
        if (current.children.some(x => x.code === childCode)) {
          rowErrors.push({ row: i + 2, success: false, message: "این دانش‌آموز برای این ولی در فایل تکرار شده است." });
          continue;
        }
        current.children.push({ code: childCode, row: i + 2, name: childName, relationship });
      } else {
        groups.set(parentCode, { parentCode, parentName, phone, children: [{ code: childCode, row: i + 2, name: childName, relationship }] });
      }
    }
    const parentGroups = [...groups.values()];
    const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
    const batchSize = Math.min(5, Math.max(1, Math.floor(Number(body.batch_size) || 5)));
    const selectedGroups = parentGroups.slice(offset, offset + batchSize);
    const includeRowErrors = body.include_row_errors !== false && offset === 0;
    const allChildCodes = [...new Set(selectedGroups.flatMap(g => g.children.map(c => c.code)))];
    const studentsResult = allChildCodes.length
      ? await admin.from("students").select("id,national_code,first_name,last_name,tenant_school_id").eq("tenant_school_id", schoolId).in("national_code", allChildCodes).limit(2000)
      : { data: [], error: null };
    if (studentsResult.error) return reply({ message: "بررسی کد ملی دانش‌آموزان انجام نشد." }, 500);
    const studentsByCode = new Map<string, any[]>();
    for (const student of studentsResult.data ?? []) {
      const code = digits(student.national_code);
      const list = studentsByCode.get(code) ?? [];
      list.push(student);
      studentsByCode.set(code, list);
    }
    const parentCodes = selectedGroups.map(group => group.parentCode);
    const accountsResult = parentCodes.length
      ? await admin.from("account_settings").select("username,email,role,auth_user_id,tenant_school_id").in("username", parentCodes).limit(1000)
      : { data: [], error: null };
    if (accountsResult.error) return reply({ message: "بررسی حساب‌های قبلی اولیا انجام نشد." }, 500);
    const accountsByUsername = new Map((accountsResult.data ?? []).map((x: any) => [clean(x.username), x]));
    const results: Array<Record<string, unknown>> = includeRowErrors ? [...rowErrors] : [];
    for (const group of selectedGroups) {
      const missing = group.children.filter(child => (studentsByCode.get(child.code) ?? []).length !== 1);
      if (missing.length) {
        results.push({ row: group.children[0].row, rows: group.children.map(x => x.row), success: false,
          message: "پرونده دانش‌آموز با کد ملی دقیقاً یک مورد در همین مدرسه پیدا نشد: " + missing.map(x => x.code).join("، ") });
        continue;
      }
      const students = group.children.map(child => (studentsByCode.get(child.code) ?? [])[0]);
      const email = group.parentCode + "@parent.frahoosh.invalid";
      const existing = accountsByUsername.get(group.parentCode);
      if (existing && (clean(existing.tenant_school_id) !== schoolId || clean(existing.role) !== "parent" || clean(existing.email).toLowerCase() !== email || !clean(existing.auth_user_id))) {
        results.push({ row: group.children[0].row, rows: group.children.map(x => x.row), success: false,
          message: "کد ملی ولی قبلاً برای حساب دیگری ثبت شده است؛ برای جلوگیری از اتصال اشتباه، تغییری انجام نشد." });
        continue;
      }
      let authUserId = clean(existing?.auth_user_id);
      let temporaryPassword = "";
      let created = false;
      try {
        if (!existing) {
          temporaryPassword = group.parentCode;
          const { data: authCreated, error: authCreateError } = await admin.auth.admin.createUser({
            email, password: temporaryPassword, email_confirm: true,
            user_metadata: { username: group.parentCode, display_name: group.parentName, role: "parent", tenant_school_id: schoolId },
            app_metadata: { must_change_password: false }
          });
          if (authCreateError || !authCreated.user) throw new Error("ساخت حساب ورود ولی انجام نشد.");
          authUserId = authCreated.user.id;
          created = true;
          const { error: accountError } = await admin.from("account_settings").insert({
            username: group.parentCode, display_name: group.parentName, phone: group.phone || null,
            email, national_code: group.parentCode, role: "parent", auth_user_id: authUserId,
            tenant_school_id: schoolId, preferences: "{}"
          });
          if (accountError) throw accountError;
          // account_settings INSERT trigger synchronizes school_memberships.
        } else {
          // account_settings UPDATE trigger reactivates/synchronizes school_memberships.
          const { error: updateError } = await admin.from("account_settings").update({
            display_name: group.parentName, phone: group.phone || null, updated_at: new Date().toISOString()
          }).eq("username", group.parentCode).eq("tenant_school_id", schoolId);
          if (updateError) throw updateError;
        }
        const links = students.map((student: any, index: number) => ({
          parent_username: group.parentCode, student_id: student.id, tenant_school_id: schoolId,
          relationship_type: group.children[index].relationship
        }));
        const { error: linkError } = await admin.from("parent_children").upsert(links, {
          onConflict: "parent_username,student_id", ignoreDuplicates: true
        });
        if (linkError) throw linkError;
        results.push({
          row: group.children[0].row, rows: group.children.map(x => x.row), success: true,
          username: group.parentCode, created, temporary_password: created ? temporaryPassword : null,
          linked_students: students.map((s: any, index: number) => ({ id: s.id, name: [s.first_name, s.last_name].filter(Boolean).join(" "), relationship_type: group.children[index].relationship }))
        });
      } catch (error) {
        if (created && authUserId) {
          await admin.from("parent_children").delete().eq("tenant_school_id", schoolId).eq("parent_username", group.parentCode);
          await admin.from("school_memberships").delete().eq("auth_user_id", authUserId).eq("school_id", schoolId);
          await admin.from("account_settings").delete().eq("username", group.parentCode).eq("tenant_school_id", schoolId);
          await admin.auth.admin.deleteUser(authUserId);
        }
        console.error("admin-manage-users import parents failed", String((error as any)?.code ?? "unknown"));
        results.push({ row: group.children[0].row, rows: group.children.map(x => x.row), success: false,
          message: "ساخت حساب یا اتصال فرزندان انجام نشد؛ اطلاعات این ولی ذخیره نشد." });
      }
    }
    const succeeded = results.filter(x => x.success).reduce((sum, x) => sum + (Array.isArray(x.rows) ? x.rows.length : 1), 0);
    const nextOffset = offset + selectedGroups.length;
    return reply({
      success: true, total: rows.length, succeeded, failed: results.filter(x => x.success === false).length, results,
      processed_parents: selectedGroups.length, total_parents: parentGroups.length,
      next_offset: nextOffset, done: nextOffset >= parentGroups.length
    });
  }

  if (action === "import_profiles") {
    const rows = Array.isArray(body.rows) ? body.rows : [];
    if (!rows.length || rows.length > 1000) return reply({ message: "فایل اطلاعات باید بین ۱ تا ۱۰۰۰ ردیف داشته باشد." }, 400);
    const digits = (v: unknown) => clean(v).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const roleOf = (v: unknown) => { const s=clean(v).toLowerCase().replace(/\s+/g," "); if(["student","دانش‌آموز","دانش آموز"].includes(s))return "student"; if(["teacher","دبیر","دبیران","معلم"].includes(s))return "teacher"; if(["executive","معاون اجرایی","معاون","معاونین"].includes(s))return "executive"; if(["educational","معاون آموزشی"].includes(s))return "educational"; if(["cultural","معاون پرورشی"].includes(s))return "cultural"; if(["advisor","مشاور"].includes(s))return "advisor"; return ""; };
    const results: Array<{row:number;success:boolean;message?:string}> = [];
    for(let i=0;i<rows.length;i++){
      const raw=rows[i]&&typeof rows[i]==="object"?rows[i] as Record<string,unknown>:{};
      const get=(...keys:string[])=>{for(const k of keys)if(raw[k]!==undefined&&clean(raw[k]))return clean(raw[k]);return "";};
      const role=roleOf(get("category","role","گروه","نقش")), national=digits(get("national_code","کد ملی")), first=get("first_name","نام"), last=get("last_name","نام خانوادگی");
      if(!role||!national||!first||!last){results.push({row:i+2,success:false,message:"گروه، کد ملی، نام و نام خانوادگی الزامی است."});continue;}
      try{
        const common:any={first_name:first,last_name:last,national_code:national,phone:get("phone","شماره تماس","تلفن")||null,religion:get("religion","دین")||null,sect:get("sect","مذهب")||null,father_name:get("father_name","نام پدر")||null,tenant_school_id:schoolId};
        let table="",payload:any={...common};
        if(role==="student"){table="students";payload={...payload,student_code:get("student_code","شماره دانش‌آموزی")||null,grade:get("grade","پایه")||null,class_name:get("class_name","کلاس","نام کلاس","پایه و کلاس")||null,parent_phone:get("parent_phone","شماره تماس اولیا","تلفن اولیا")||null,mother_name:get("mother_name","نام مادر")||null,birth_date:get("birth_date","تاریخ تولد")||null,email:get("email","ایمیل")||null,address:get("address","نشانی","آدرس")||null};}
        else if(role==="teacher"){table="teachers";payload={...payload,mobile:get("mobile","موبایل")||get("phone","شماره تماس")||null,email:get("email","ایمیل")||null,subject:get("subject","درس")||null,grades:get("grades","پایه‌های تدریس")||null,employee_code:get("employee_code","کد پرسنلی")||null,description:get("description","توضیحات")||null};}
        else{table="staff";payload={...payload,role,employee_code:get("employee_code","کد پرسنلی")||null,employment_status:get("employment_status","وضعیت استخدام")||null,description:get("description","توضیحات")||null};}
        const existing=await admin.from(table).select("id").eq("tenant_school_id",schoolId).eq("national_code",national).maybeSingle();if(existing.error)throw existing.error;
        const write=existing.data?await admin.from(table).update(payload).eq("id",existing.data.id).eq("tenant_school_id",schoolId):await admin.from(table).insert(payload);if(write.error)throw write.error;
        results.push({row:i+2,success:true});
      }catch(e){results.push({row:i+2,success:false,message:String((e as any)?.message??"ذخیره ناموفق بود.")});}
    }
    return reply({success:true,total:rows.length,succeeded:results.filter(x=>x.success).length,failed:results.filter(x=>!x.success).length,results});
  }

  if (action === "import_schedule") {
    const rows=Array.isArray(body.rows)?body.rows:[];if(!rows.length||rows.length>3000)return reply({message:"فایل برنامه باید بین ۱ تا ۳۰۰۰ ردیف داشته باشد."},400);
    const digits=(v:unknown)=>clean(v).replace(/[۰-۹]/g,d=>String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g,d=>String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const results:Array<{row:number;success:boolean;message?:string}>=[];
    for(let i=0;i<rows.length;i++){
      const raw=rows[i]&&typeof rows[i]==="object"?rows[i] as Record<string,unknown>:{};
      const val=(...keys:string[])=>{for(const k of keys)if(raw[k]!==undefined&&clean(raw[k]))return clean(raw[k]);return "";};
      const className=val("class_name","کلاس","نام کلاس","پایه و کلاس"),weekday=val("weekday","روز","روز هفته","روز هفته تحصیلی"),subject=val("subject","درس","نام درس"),teacherName=val("teacher","teacher_name","نام دبیر","دبیر","نام و نام خانوادگی دبیر"),period=Number(digits(val("period","زنگ","شماره زنگ","ساعت تدریس","bell"))),grade=val("grade","پایه")||className.split("/")[0]||"",bell=val("bell","زنگ","شماره زنگ","period")||String(period||"");
      if(!className||!weekday||!subject||!teacherName||!Number.isInteger(period)||period<1||period>12){results.push({row:i+2,success:false,message:"کلاس، روز، درس، نام دبیر و شماره زنگ ۱ تا ۱۲ الزامی است."});continue;}
      try{
        const row={teacher:teacherName,subject,grade,class_name:className,weekday,bell,week_index:Number(digits(val("week_index","هفته")))||1,created_at:new Date().toISOString(),tenant_school_id:schoolId};
        const existing=await admin.from("generated_weekly_schedule").select("id").eq("tenant_school_id",schoolId).eq("class_name",className).eq("weekday",weekday).eq("bell",bell).eq("subject",subject).eq("teacher",teacherName).maybeSingle();if(existing.error)throw existing.error;
        const write=existing.data?await admin.from("generated_weekly_schedule").update(row).eq("id",existing.data.id).eq("tenant_school_id",schoolId):await admin.from("generated_weekly_schedule").insert(row);if(write.error)throw write.error;
        results.push({row:i+2,success:true});
      }catch(e){results.push({row:i+2,success:false,message:String((e as any)?.message??"ذخیره برنامه ناموفق بود.")});}
    }
    return reply({success:true,total:rows.length,succeeded:results.filter(x=>x.success).length,failed:results.filter(x=>!x.success).length,results});
  }




  if (action === "create_student_profile") {
    const digits = (value: unknown) => clean(value)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/\D/g, "");
    const nationalCode = digits(body.national_code);
    const firstName = clean(body.first_name), lastName = clean(body.last_name);
    let phone = digits(body.phone);
    if (phone.startsWith("98") && phone.length === 12) phone = "0" + phone.slice(2);
    if (phone.startsWith("9") && phone.length === 10) phone = "0" + phone;
    if (!/^\d{10}$/.test(nationalCode) || !firstName || !lastName) {
      return reply({ message: "نام، نام خانوادگی و کد ملی ۱۰ رقمی الزامی است." }, 400);
    }
    if (phone && !/^09\d{9}$/.test(phone)) return reply({ message: "شماره همراه باید با قالب 09123456789 وارد شود." }, 400);
    const { data: matches, error: lookupError } = await admin.from("students")
      .select("id").eq("tenant_school_id", schoolId).eq("national_code", nationalCode).limit(2);
    if (lookupError) return reply({ message: "بررسی پرونده‌های تکراری انجام نشد." }, 500);
    if ((matches ?? []).length) return reply({ message: "برای این کد ملی از قبل پرونده دانش‌آموز وجود دارد؛ اطلاعات قبلی تغییر نکرد." }, 409);
    const { data: inserted, error: insertError } = await admin.from("students").insert({
      first_name: firstName, last_name: lastName, national_code: nationalCode,
      grade: clean(body.grade) || null, class_name: clean(body.class_name) || null,
      phone: phone || null, tenant_school_id: schoolId
    }).select("id").single();
    if (insertError || !inserted) {
      console.error("admin create single student profile failed", insertError?.code ?? "missing row");
      return reply({ message: "ثبت پرونده دانش‌آموز انجام نشد." }, 500);
    }
    return reply({ success: true, student_id: inserted.id, national_code: nationalCode,
      message: "پرونده دانش‌آموز در همین مدرسه ثبت شد." }, 201);
  }

  if (action === "ensure_student_account") {
    const digits = (value: unknown) => clean(value)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
      .replace(/\D/g, "");
    const code = digits(body.national_code);
    if (!/^\d{10}$/.test(code)) return reply({ message: "کد ملی دانش‌آموز باید ۱۰ رقم باشد." }, 400);
    const { data: profiles, error: profileError } = await admin.from("students")
      .select("id,first_name,last_name,national_code").eq("tenant_school_id", schoolId).eq("national_code", code).limit(2);
    if (profileError) return reply({ message: "بررسی پرونده دانش‌آموز انجام نشد." }, 500);
    if ((profiles ?? []).length !== 1) return reply({ message: "برای این کد ملی دقیقاً یک پرونده دانش‌آموز در همین مدرسه پیدا نشد." }, 409);
    const { data: usernameOwners, error: ownerError } = await admin.from("account_settings")
      .select("username,role,auth_user_id,tenant_school_id,email").eq("username", code).limit(10);
    if (ownerError) return reply({ message: "بررسی نام کاربری انجام نشد." }, 500);
    const owners = usernameOwners ?? [];
    if (owners.some((x: any) => clean(x.tenant_school_id) !== schoolId || clean(x.role) !== "student")) {
      return reply({ message: "این کد ملی قبلاً به حسابی با نقش یا مدرسه دیگر اختصاص یافته است؛ تغییری انجام نشد." }, 409);
    }
    if (owners.length > 1) return reply({ message: "برای این نام کاربری چند حساب پیدا شد؛ بررسی مدیر لازم است." }, 409);
    const existing = owners[0] as any;
    if (existing?.auth_user_id) {
      return reply({ success: true, created: false, username: code,
        message: "حساب ورود دانش‌آموز از قبل وجود دارد؛ رمز قبلی بدون تغییر حفظ شد." });
    }
    const student = profiles[0] as any;
    const email = clean(existing?.email) || code + "@student.frahoosh.invalid";
    const displayName = [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" ");
    // A previous attempt may have created the Auth user but failed before
    // account_settings was linked. Recover only an exact email + metadata match.
    let authUserId = "";
    let createdAuthUser = false;
    const matchingAuthUsers: any[] = [];
    for (let page = 1; page <= 100; page++) {
      const { data: authPage, error: authListError } = await admin.auth.admin.listUsers({ page, perPage: 1000 });
      if (authListError) {
        console.error("admin ensure student account auth lookup failed", authListError.code ?? "unknown");
        return reply({ message: "بررسی حساب ورود قبلی انجام نشد؛ هیچ تغییری اعمال نشد." }, 500);
      }
      matchingAuthUsers.push(...(authPage.users ?? []).filter((user: any) =>
        clean(user.email).toLowerCase() === email.toLowerCase()
      ));
      if (matchingAuthUsers.length || (authPage.users ?? []).length < 1000) break;
    }
    if (matchingAuthUsers.length > 1) {
      return reply({ message: "چند حساب احراز هویت با ایمیل این دانش‌آموز پیدا شد؛ بررسی مدیر لازم است." }, 409);
    }
    if (matchingAuthUsers.length === 1) {
      const recovered = matchingAuthUsers[0] as any;
      const metadata = recovered.user_metadata ?? {};
      if (clean(metadata.username) !== code || clean(metadata.role).toLowerCase() !== "student" ||
          clean(metadata.tenant_school_id) !== schoolId) {
        return reply({ message: "حسابی با این ایمیل وجود دارد اما هویت یا مدرسه آن با این دانش‌آموز تطبیق ندارد؛ تغییری انجام نشد." }, 409);
      }
      const { data: linkedAccounts, error: linkedError } = await admin.from("account_settings")
        .select("auth_user_id,role,tenant_school_id").eq("auth_user_id", recovered.id).limit(2);
      if (linkedError) return reply({ message: "بررسی اتصال حساب قبلی انجام نشد." }, 500);
      if ((linkedAccounts ?? []).length) {
        return reply({ message: "این حساب ورود قبلاً به یک پرونده متصل شده است؛ بررسی مدیر لازم است." }, 409);
      }
      const { data: memberships, error: membershipError } = await admin.from("school_memberships")
        .select("school_id,role").eq("auth_user_id", recovered.id).limit(20);
      if (membershipError) return reply({ message: "بررسی عضویت حساب قبلی انجام نشد." }, 500);
      if ((memberships ?? []).some((membership: any) =>
        clean(membership.school_id) !== schoolId || clean(membership.role).toLowerCase() !== "student"
      )) {
        return reply({ message: "حساب قبلی به مدرسه یا نقش دیگری تعلق دارد؛ تغییری انجام نشد." }, 409);
      }
      authUserId = recovered.id;
    } else {
      const { data: authCreated, error: authError } = await admin.auth.admin.createUser({
        email, password: code, email_confirm: true,
        user_metadata: { username: code, display_name: displayName, role: "student", tenant_school_id: schoolId },
        app_metadata: { must_change_password: false, password_reset_at: new Date().toISOString() }
      });
      if (authError || !authCreated.user) {
        console.error("admin ensure student account failed", authError?.code ?? "missing user");
        return reply({ message: "ساخت حساب ورود دانش‌آموز انجام نشد؛ پرونده ثبت شده و حساب ورود ساخته نشد." }, 409);
      }
      authUserId = authCreated.user.id;
      createdAuthUser = true;
    }
    const write = existing
      ? await admin.from("account_settings").update({
          username: code, national_code: code, email, auth_user_id: authUserId, role: "student",
          display_name: displayName, tenant_school_id: schoolId, updated_at: new Date().toISOString()
        }).eq("username", code).eq("tenant_school_id", schoolId)
      : await admin.from("account_settings").insert({
          username: code, national_code: code, email, auth_user_id: authUserId, role: "student",
          display_name: displayName, tenant_school_id: schoolId, preferences: "{}"
        });
    if (write.error) {
      if (createdAuthUser) await admin.auth.admin.deleteUser(authUserId);
      console.error("admin ensure student account profile failed", write.error.code);
      return reply({ message: "پرونده ثبت شده، اما ذخیره حساب ورود دانش‌آموز ناموفق بود." }, 500);
    }
    return reply({ success: true, created: true, username: code, temporary_password: code,
      message: "حساب ورود دانش‌آموز ساخته شد؛ نام کاربری و رمز اولیه برابر کد ملی است و تغییر رمز در نخستین ورود اجباری است." }, 201);
  }

  if (action === "reset_student_accounts") {
    if (body.confirm !== "RESET_ALL_STUDENTS") return reply({ message: "تأیید بازنشانی گروهی معتبر نیست." }, 400);
    const { data: allStudents, error: studentsError } = await admin.from("students")
      .select("id,first_name,last_name,national_code").eq("tenant_school_id", schoolId).order("id").limit(2000);
    if (studentsError) return reply({ message: "فهرست دانش‌آموزان دریافت نشد." }, 500);
    const offset = Math.max(0, Math.floor(Number(body.offset) || 0));
    const batchSize = Math.min(10, Math.max(1, Math.floor(Number(body.batch_size) || 8)));
    const students = (allStudents ?? []).slice(offset, offset + batchSize);
    const digits = (v: unknown) => clean(v)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const counts = { total: (allStudents ?? []).length, created: 0, reset: 0, skipped: 0, failed: 0 };
    const allNormalized = (allStudents ?? []).map((s: any) => ({ ...s, code: digits(s.national_code) }));
    const normalized = allNormalized.slice(offset, offset + batchSize);
    const byCode = new Map<string, any[]>();
    for (const student of allNormalized) { const group = byCode.get(student.code) ?? []; group.push(student); byCode.set(student.code, group); }
    for (const student of normalized) {
      const code = student.code;
      if (!/^\d{10}$/.test(code) || (byCode.get(code)?.length ?? 0) !== 1) { counts.skipped++; continue; }
      let createdAuthId = "";
      try {
        const { data: matching, error: matchingError } = await admin.from("account_settings")
          .select("username,email,role,auth_user_id,national_code,tenant_school_id")
          .eq("national_code", code).limit(10);
        if (matchingError) throw matchingError;
        const sameSchool = (matching ?? []).filter((a: any) => clean(a.tenant_school_id) === schoolId);
        if (sameSchool.length > 1 || sameSchool.some((a: any) => clean(a.role).toLowerCase() !== "student")) { counts.skipped++; continue; }
        const account: any = sameSchool[0] ?? null;
        const { data: usernameOwners, error: usernameError } = await admin.from("account_settings")
          .select("username,auth_user_id,role,tenant_school_id").eq("username", code).limit(5);
        if (usernameError) throw usernameError;
        if ((usernameOwners ?? []).some((a: any) => account ? clean(a.username) !== clean(account.username) : true)) { counts.skipped++; continue; }
        let authUserId = clean(account?.auth_user_id);
        if (account && authUserId) {
          const { data: authRow, error: authReadError } = await admin.auth.admin.getUserById(authUserId);
          if (authReadError || !authRow.user || !clean(authRow.user.email)) throw new Error("حساب احراز هویت یا ایمیل آن موجود نیست.");
          const { data: allMemberships, error: allMembershipsError } = await admin.from("school_memberships")
            .select("school_id,role").eq("auth_user_id", authUserId).limit(20);
          if (allMembershipsError) throw allMembershipsError;
          if ((allMemberships ?? []).some((m: any) => clean(m.school_id) !== schoolId || clean(m.role).toLowerCase() !== "student")) {
            counts.skipped++; continue;
          }
          const { error: accountUpdateError } = await admin.from("account_settings").update({
            username: code, national_code: code, email: clean(authRow.user.email), updated_at: new Date().toISOString()
          }).eq("auth_user_id", authUserId).eq("tenant_school_id", schoolId);
          if (accountUpdateError) throw accountUpdateError;
          // The account_settings UPDATE trigger reactivates/creates the school membership.
          // Do not write school_memberships here; the trigger owns this synchronization.
          const nextMetadata = { ...(authRow.user.app_metadata ?? {}), must_change_password: false, password_reset_at: new Date().toISOString() };
          const { error: resetError } = await admin.auth.admin.updateUserById(authUserId, { password: code, app_metadata: nextMetadata });
          if (resetError) throw resetError;
          counts.reset++;
          continue;
        }
        if (account && !authUserId) { counts.skipped++; continue; }
        const email = clean(account?.email) || code + "@student.frahoosh.invalid";
        const { data: authCreated, error: authCreateError } = await admin.auth.admin.createUser({
          email, password: code, email_confirm: true,
          user_metadata: { username: code, display_name: [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" "), role: "student", tenant_school_id: schoolId },
          app_metadata: { must_change_password: false, password_reset_at: new Date().toISOString() }
        });
        if (authCreateError || !authCreated.user) throw authCreateError ?? new Error("ساخت حساب احراز هویت ناموفق بود.");
        authUserId = authCreated.user.id; createdAuthId = authUserId;
        if (account) {
          const { error } = await admin.from("account_settings").update({
            username: code, national_code: code, email, auth_user_id: authUserId, role: "student",
            display_name: [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" "),
            updated_at: new Date().toISOString()
          }).eq("username", account.username).eq("tenant_school_id", schoolId);
          if (error) throw error;
        } else {
          const { error } = await admin.from("account_settings").insert({
            username: code, national_code: code, email, auth_user_id: authUserId, role: "student",
            display_name: [clean(student.first_name), clean(student.last_name)].filter(Boolean).join(" "),
            tenant_school_id: schoolId, preferences: "{}"
          });
          if (error) throw error;
        }
        // The account_settings INSERT trigger creates the school membership.
        // Avoid a second INSERT here: the unique membership key would reject it.
        counts.created++;
      } catch (error) {
        if (createdAuthId) {
          await admin.from("school_memberships").delete().eq("auth_user_id", createdAuthId).eq("school_id", schoolId);
          await admin.from("account_settings").delete().eq("auth_user_id", createdAuthId).eq("tenant_school_id", schoolId);
          await admin.auth.admin.deleteUser(createdAuthId);
        }
        counts.failed++;
        console.error("admin student account reset failed", JSON.stringify({ student_id: student.id, code: (error as any)?.code ?? null }));
      }
    }
    const nextOffset = offset + normalized.length;
    return reply({ success: true, ...counts, processed: normalized.length,
      next_offset: nextOffset, done: nextOffset >= (allStudents ?? []).length,
      message: "بخش فعلی عملیات حساب‌های دانش‌آموزی انجام شد. نام کاربری و رمز موقت موارد موفق برابر کد ملی ۱۰ رقمی است و تغییر رمز در نخستین ورود اجباری خواهد بود."
    });
  }

  if (action === "reset_all_parent_passwords") {
    if (body.confirm !== "RESET_ALL_PARENTS") return reply({ message: "تأیید بازنشانی گروهی اولیا معتبر نیست." }, 400);
    const { data: parents, error: parentsError } = await admin.from("account_settings")
      .select("auth_user_id,username,national_code,role,tenant_school_id")
      .eq("tenant_school_id", schoolId).eq("role", "parent").limit(2000);
    if (parentsError) return reply({ message: "فهرست حساب‌های اولیا دریافت نشد." }, 500);
    const digits = (value: unknown) => clean(value)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const counts = { total: (parents ?? []).length, reset: 0, skipped: 0, failed: 0 };
    for (const parent of parents ?? []) {
      const nationalCode = digits(parent.national_code);
      const username = digits(parent.username);
      const authUserId = clean(parent.auth_user_id);
      if (!authUserId || !/^\d{10}$/.test(nationalCode) || username !== nationalCode ||
          clean(parent.tenant_school_id) !== schoolId || clean(parent.role) !== "parent") {
        counts.skipped++;
        continue;
      }
      try {
        const { data: targetAuth, error: targetAuthError } = await admin.auth.admin.getUserById(authUserId);
        if (targetAuthError || !targetAuth.user) throw new Error("حساب احراز هویت پیدا نشد.");
        const nextAppMetadata = {
          ...(targetAuth.user.app_metadata ?? {}),
          must_change_password: false,
          password_reset_at: new Date().toISOString(),
        };
        const { error: resetError } = await admin.auth.admin.updateUserById(authUserId, {
          password: nationalCode,
          app_metadata: nextAppMetadata,
        });
        if (resetError) throw resetError;
        counts.reset++;
      } catch (error) {
        counts.failed++;
        console.error("admin bulk parent password reset failed", JSON.stringify({
          auth_user_id: authUserId, code: (error as any)?.code ?? null
        }));
      }
    }
    return reply({
      success: true, ...counts,
      message: "رمز اولیه حساب‌های معتبر اولیا به کد ملی بازنشانی شد؛ تغییر رمز در نخستین ورود اجباری است."
    });
  }

  const targetId = clean(body.auth_user_id);
  if (!targetId || targetId === auth.user.id) return reply({ message: "حساب هدف نامعتبر است." }, 400);
  const { data: target, error: targetError } = await admin.from("account_settings")
    .select("auth_user_id,role,tenant_school_id,username,national_code,phone").eq("auth_user_id", targetId).maybeSingle();
  if (targetError || !target) return reply({ message: "کاربر هدف پیدا نشد." }, 404);
  if (clean(target.tenant_school_id) !== schoolId) return reply({ message: "امکان تغییر کاربران مدرسه دیگر وجود ندارد." }, 403);
  if (managerRoles.includes(clean(target.role).toLowerCase())) return reply({ message: "تغییر یا غیرفعال‌سازی حساب مدیریتی از این بخش مجاز نیست." }, 403);

  if (action === "reset_individual_password") {
    const role = clean(target.role).toLowerCase();
    if (!["teacher", "student", "parent"].includes(role)) {
      return reply({ message: "بازیابی فردی فقط برای حساب دبیر، دانش‌آموز یا ولی مجاز است." }, 403);
    }
    const digits = (value: unknown) => clean(value)
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const normalizedNationalCode = (value: unknown) => {
      const code = digits(value).replace(/\D/g, "");
      return code.length === 9 ? "0" + code : code;
    };
    let temporaryPassword = "";
    if (role === "teacher") {
      let phone = digits(target.phone).replace(/\D/g, "");
      if (phone.length === 10 && phone.startsWith("9")) phone = "0" + phone;
      if (!/^09\d{9}$/.test(phone)) {
        return reply({ message: "شماره همراه ثبت‌شده برای این دبیر معتبر نیست؛ رمز تغییر نکرد." }, 409);
      }
      temporaryPassword = phone;
    } else {
      const nationalCode = normalizedNationalCode(target.national_code || target.username);
      if (!/^\d{10}$/.test(nationalCode)) {
        return reply({ message: "کد ملی ثبت‌شده برای این حساب معتبر نیست؛ برای جلوگیری از بازنشانی حساب اشتباه، تغییری انجام نشد." }, 409);
      }
      if (role === "parent" && digits(target.username) !== nationalCode) {
        return reply({ message: "نام کاربری و کد ملی ولی یکسان نیست؛ بازنشانی خودکار انجام نشد." }, 409);
      }
      if (role === "student") {
        const possibleStoredCodes = [...new Set([nationalCode, nationalCode.slice(1)])];
        const { data: matchingProfiles, error: profileError } = await admin.from("students")
          .select("id").eq("tenant_school_id", schoolId).in("national_code", possibleStoredCodes).limit(2);
        if (profileError) {
          console.error("admin individual account profile lookup failed", profileError.code);
          return reply({ message: "پرونده دانش‌آموز برای تأیید هویت دریافت نشد." }, 500);
        }
        if ((matchingProfiles ?? []).length !== 1) {
          return reply({ message: "برای این کد ملی دقیقاً یک پرونده دانش‌آموز در همین مدرسه پیدا نشد؛ رمز تغییر نکرد." }, 409);
        }
      }
      temporaryPassword = nationalCode;
    }
    const { data: targetAuth, error: targetAuthError } = await admin.auth.admin.getUserById(targetId);
    if (targetAuthError || !targetAuth.user) return reply({ message: "حساب ورود فرد پیدا نشد." }, 404);
    const nextAppMetadata = {
      ...(targetAuth.user.app_metadata ?? {}),
      must_change_password: false,
      password_reset_at: new Date().toISOString(),
    };
    const { error: resetError } = await admin.auth.admin.updateUserById(targetId, {
      password: temporaryPassword,
      app_metadata: nextAppMetadata,
    });
    if (resetError) {
      console.error("admin individual account password reset failed", JSON.stringify({ role, code: resetError.code ?? null }));
      return reply({ message: "بازیابی رمز حساب فرد انجام نشد." }, 500);
    }
    const roleLabel = role === "teacher" ? "دبیر" : role === "student" ? "دانش‌آموز" : "ولی";
    const credentialLabel = role === "teacher" ? "شماره همراه ثبت‌شده" : "کد ملی ثبت‌شده";
    return reply({ success: true, message: "رمز فقط حساب همین " + roleLabel + " به " + credentialLabel + " بازنشانی شد؛ تغییر رمز در ورود بعدی اجباری است." });
  }

  if (action === "reset_parent_password") {
    if (clean(target.role).toLowerCase() !== "parent") return reply({ message: "بازنشانی این رمز فقط برای حساب ولی مجاز است." }, 403);
    const initialPassword = clean(target.national_code).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    if (!/^\d{10}$/.test(initialPassword) || clean(target.username) !== initialPassword) {
      return reply({ message: "کد ملی حساب ولی معتبر نیست؛ بازنشانی خودکار انجام نشد." }, 409);
    }
    const { data: targetAuth, error: targetAuthError } = await admin.auth.admin.getUserById(targetId);
    if (targetAuthError || !targetAuth.user) return reply({ message: "حساب احراز هویت ولی پیدا نشد." }, 404);
    const nextAppMetadata = {
      ...(targetAuth.user.app_metadata ?? {}),
      must_change_password: false,
      password_reset_at: new Date().toISOString(),
    };
    const { error: resetError } = await admin.auth.admin.updateUserById(targetId, {
      password: initialPassword,
      app_metadata: nextAppMetadata,
    });
    if (resetError) {
      console.error("admin parent password reset failed", resetError.message);
      return reply({ message: "بازنشانی رمز ولی انجام نشد." }, 500);
    }
    return reply({ success: true, message: "رمز اولیه ولی به کد ملی بازنشانی شد؛ تغییر آن در ورود بعدی اجباری است." });
  }

  if (action === "set_role") {
    const role = clean(body.role);
    if (!assignableRoles.includes(role)) return reply({ message: "نقش انتخاب‌شده مجاز نیست." }, 400);
    const { error: accountUpdateError } = await admin.from("account_settings")
      .update({ role, updated_at: new Date().toISOString() }).eq("auth_user_id", targetId).eq("tenant_school_id", schoolId);
    if (accountUpdateError) {
      console.error("admin-manage-users role update failed", accountUpdateError.code);
      return reply({ message: "نقش کاربر ذخیره نشد." }, 500);
    }
    const { data: membership, error: membershipReadError } = await admin.from("school_memberships")
      .select("id").eq("auth_user_id", targetId).eq("school_id", schoolId).maybeSingle();
    if (membershipReadError) return reply({ message: "نقش ذخیره شد، اما همگام‌سازی عضویت کامل نشد؛ بررسی لازم است." }, 500);
    const membershipWrite = membership
      ? await admin.from("school_memberships").update({ role, updated_at: new Date().toISOString() }).eq("id", membership.id)
      : await admin.from("school_memberships").insert({ auth_user_id: targetId, school_id: schoolId, role, is_active: true });
    if (membershipWrite.error) {
      console.error("admin-manage-users membership role update failed", membershipWrite.error.code);
      return reply({ message: "نقش حساب تغییر کرد اما عضویت همگام نشد؛ لطفاً وضعیت را بررسی کنید." }, 500);
    }
    return reply({ success: true, message: "نقش کاربر ذخیره شد." });
  }

  if (action === "set_active") {
    const isActive = body.is_active === true;
    const { data: membership, error: membershipReadError } = await admin.from("school_memberships")
      .select("id").eq("auth_user_id", targetId).eq("school_id", schoolId).maybeSingle();
    if (membershipReadError) return reply({ message: "وضعیت عضویت بررسی نشد." }, 500);
    if (membership) {
      const { error } = await admin.from("school_memberships")
        .update({ is_active: isActive, updated_at: new Date().toISOString() }).eq("id", membership.id);
      if (error) return reply({ message: "وضعیت کاربر ذخیره نشد." }, 500);
    } else {
      const role = clean(target.role);
      if (!assignableRoles.includes(role)) return reply({ message: "نقش این کاربر نیازمند بررسی مدیر سامانه است." }, 409);
      const { error } = await admin.from("school_memberships")
        .insert({ auth_user_id: targetId, school_id: schoolId, role, is_active: isActive });
      if (error) return reply({ message: "وضعیت عضویت ذخیره نشد." }, 500);
    }
    return reply({ success: true, message: isActive ? "دسترسی کاربر فعال شد." : "دسترسی کاربر در این مدرسه غیرفعال شد." });
  }
  return reply({ message: "عملیات پشتیبانی نمی‌شود." }, 400);
});