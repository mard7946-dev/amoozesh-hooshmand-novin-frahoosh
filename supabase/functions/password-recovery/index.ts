import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const digits = (value: unknown) => clean(value)
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const normalized = (value: unknown) => digits(value).replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").toLowerCase();
const normalizeSchoolCode = (value: unknown) => digits(value).replace(/[‐‑‒–—−]/g, "-")
  .replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").toUpperCase();
function usernameVariants(raw: string) {
  const value = digits(raw);
  const number = value.replace(/\D/g, "");
  const variants = new Set<string>([value]);
  if (number) variants.add(number);
  if (number.startsWith("98") && number.length === 12) variants.add("0" + number.slice(2));
  if (number.startsWith("9") && number.length === 10) variants.add("0" + number);
  if (number.startsWith("0") && number.length === 11) variants.add(number.slice(1));
  return [...variants].filter(Boolean);
}
function serviceKey() {
  let key = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  const raw = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  if (!raw) return key;
  try {
    const parsed = JSON.parse(raw);
    const candidate = typeof parsed === "string" ? parsed :
      parsed.default ?? parsed.service_role ?? parsed.serviceRole ?? parsed.service_role_key;
    if (typeof candidate === "string" && candidate.trim()) key = candidate.trim();
  } catch {
    if (raw.startsWith("sb_secret_") || raw.startsWith("eyJ")) key = raw;
  }
  return key;
}
async function sha256(value: string) {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
function roleValues(role: string) {
  const values: Record<string, string[]> = {
    manager: ["manager"],
    deputy: ["executive", "educational", "cultural", "deputy", "executive_deputy", "educational_deputy"],
    teacher: ["teacher"],
    student: ["student"],
    parent: ["parent"],
    counselor: ["advisor", "counselor", "cultural"],
  };
  return values[role] ?? [];
}
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const body = await req.json().catch(() => ({}));
  const username = clean(body?.username);
  const role = clean(body?.role);
  const schoolCode = normalizeSchoolCode(body?.school_code);
  const identityValue = normalized(body?.identity_value);
  const registeredPhone = normalized(body?.registered_phone);
  const childStudentCode = normalized(body?.child_student_code);
  const newPassword = String(body?.new_password ?? "");
  const action = clean(body?.action);
  if (action !== "self_recover" && action !== "manager_reset") return reply({ message: "درخواست بازیابی معتبر نیست." }, 400);
  if (action === "self_recover" && (!username || username.length > 160 || !roleValues(role).length ||
      !/^[A-Z0-9-]{3,40}$/.test(schoolCode) || newPassword.length < 10 || newPassword.length > 128)) {
    return reply({ message: "اطلاعات بازیابی کامل یا معتبر نیست." }, 400);
  }
  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "").trim();
  const key = serviceKey();
  if (!url || !anonKey || !key) return reply({ message: "سرویس بازیابی موقتاً در دسترس نیست." }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  try {
    if (action === "manager_reset") {
      const authorization = req.headers.get("authorization") ?? "";
      const accessToken = authorization.replace(/^Bearer\s+/i, "").trim();
      const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
      if (authError || !authData.user) return reply({ message: "برای بازنشانی مدیریتی، ابتدا با حساب مدیر مدرسه وارد شوید." }, 401);
      const schoolId = clean(body?.school_id);
      const targetUsername = clean(body?.target_username);
      const targetRole = clean(body?.target_role);
      if (!schoolId || !targetUsername || !roleValues(targetRole).length ||
          newPassword.length < 10 || newPassword.length > 128) {
        return reply({ message: "اطلاعات بازنشانی مدیریتی کامل یا معتبر نیست." }, 400);
      }
      const { data: school, error: schoolError } = await admin.from("schools")
        .select("id,status").eq("id", schoolId).maybeSingle();
      if (schoolError || !school || school.status !== "active") return reply({ message: "مدرسه فعال و معتبر نیست." }, 403);
      const { data: managerProfile, error: managerError } = await admin.from("account_settings")
        .select("auth_user_id,tenant_school_id,role").eq("auth_user_id", authData.user.id)
        .eq("tenant_school_id", school.id).eq("role", "manager").maybeSingle();
      if (managerError || !managerProfile) return reply({ message: "این حساب مدیر مجاز همین مدرسه نیست." }, 403);
      const { data: managerMembership, error: managerMembershipError } = await admin.from("school_memberships")
        .select("id").eq("auth_user_id", authData.user.id).eq("school_id", school.id)
        .eq("role", "manager").eq("is_active", true).maybeSingle();
      if (managerMembershipError || !managerMembership) return reply({ message: "عضویت فعال مدیر در این مدرسه تأیید نشد." }, 403);
      const { data: targets, error: targetError } = await admin.from("account_settings")
        .select("username,role,auth_user_id,tenant_school_id")
        .in("username", usernameVariants(targetUsername)).eq("tenant_school_id", school.id).limit(10);
      if (targetError) return reply({ message: "بررسی حساب مقصد انجام نشد؛ دوباره تلاش کنید." }, 503);
      const targetMatches = (targets ?? []).filter(row => roleValues(targetRole).includes(clean(row.role).toLowerCase()) && row.auth_user_id);
      if (targetMatches.length !== 1) return reply({ message: "حساب مقصد یکتا در همین مدرسه پیدا نشد؛ نقش و نام کاربری را بررسی کنید." }, 409);
      const target = targetMatches[0];
      if (!target?.auth_user_id) return reply({ message: "حساب مقصد در همین مدرسه پیدا نشد." }, 404);
      const { data: targetMembership, error: targetMembershipError } = await admin.from("school_memberships")
        .select("id").eq("auth_user_id", target.auth_user_id).eq("school_id", school.id)
        .eq("is_active", true).in("role", roleValues(targetRole)).limit(1).maybeSingle();
      if (targetMembershipError || !targetMembership) return reply({ message: "عضویت فعال حساب مقصد در همین مدرسه تأیید نشد." }, 403);
      if (newPassword === targetUsername) return reply({ message: "رمز جدید نباید با نام کاربری حساب مقصد یکسان باشد." }, 400);
      const { data: audit, error: auditError } = await admin.from("password_recovery_manager_audit")
        .insert({ tenant_school_id: school.id, actor_auth_user_id: authData.user.id,
          target_auth_user_id: target.auth_user_id, target_role: targetRole, outcome: "started" })
        .select("id").single();
      if (auditError || !audit) return reply({ message: "ثبت رویداد امنیتی انجام نشد؛ بازنشانی متوقف شد." }, 503);
      const { data: targetAuth, error: targetAuthError } = await admin.auth.admin.getUserById(target.auth_user_id);
      if (targetAuthError || !targetAuth.user) {
        await admin.from("password_recovery_manager_audit").update({ outcome: "failed", completed_at: new Date().toISOString() }).eq("id", audit.id);
        return reply({ message: "حساب مقصد در سرویس احراز هویت پیدا نشد." }, 404);
      }
      const nextMetadata = { ...(targetAuth.user.app_metadata ?? {}), must_change_password: false,
        password_reset_by_manager_at: new Date().toISOString(), password_changed_at: new Date().toISOString() };
      const { error: resetError } = await admin.auth.admin.updateUserById(target.auth_user_id,
        { password: newPassword, app_metadata: nextMetadata });
      if (resetError) {
        await admin.from("password_recovery_manager_audit").update({ outcome: "failed", completed_at: new Date().toISOString() }).eq("id", audit.id);
        return reply({ message: "بازنشانی رمز انجام نشد؛ دوباره تلاش کنید." }, 500);
      }
      await admin.from("password_recovery_manager_audit").update({ outcome: "succeeded", completed_at: new Date().toISOString() }).eq("id", audit.id);
      return reply({ password_changed: true, message: "رمز حساب با موفقیت توسط مدیر مجاز مدرسه بازنشانی شد." });
    }
    const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    const lookupHash = await sha256(serviceKey() + "|" + [schoolCode, role, normalized(username)].join("|"));
    const ipHash = await sha256(serviceKey() + "|" + ip);
    const since = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const [lookupCount, ipCount] = await Promise.all([
      admin.from("password_recovery_attempts").select("id", { count: "exact", head: true })
        .eq("lookup_hash", lookupHash).gte("attempted_at", since),
      admin.from("password_recovery_attempts").select("id", { count: "exact", head: true })
        .eq("ip_hash", ipHash).gte("attempted_at", since),
    ]);
    if (lookupCount.error || ipCount.error) return reply({ message: "بررسی امنیتی بازیابی انجام نشد؛ بعداً تلاش کنید." }, 503);
    if ((lookupCount.count ?? 0) >= 5 || (ipCount.count ?? 0) >= 20) {
      return reply({ message: "تعداد تلاش‌های بازیابی زیاد است؛ ۱۵ دقیقه دیگر دوباره تلاش کنید." }, 429);
    }
    const { data: attempt, error: attemptError } = await admin.from("password_recovery_attempts")
      .insert({ lookup_hash: lookupHash, ip_hash: ipHash, succeeded: false }).select("id").single();
    if (attemptError || !attempt) return reply({ message: "ثبت تلاش امنیتی انجام نشد؛ بعداً دوباره تلاش کنید." }, 503);

    const { data: school, error: schoolError } = await admin.from("schools")
      .select("id,status").eq("school_code", schoolCode).maybeSingle();
    if (schoolError || !school || school.status !== "active") {
      return reply({ message: "اطلاعات واردشده با حساب فعال مدرسه مطابقت ندارد یا بازیابی برای این حساب فعال نیست." }, 400);
    }
    const variants = usernameVariants(username);
    const { data: accounts, error: accountError } = await admin.from("account_settings")
      .select("username,national_code,phone,role,auth_user_id,tenant_school_id")
      .in("username", variants).eq("tenant_school_id", school.id).limit(10);
    if (accountError) return reply({ message: "بررسی حساب انجام نشد؛ دوباره تلاش کنید." }, 503);
    const accountMatches = (accounts ?? []).filter(row => roleValues(role).includes(clean(row.role).toLowerCase()) && row.auth_user_id);
    if (accountMatches.length !== 1) return reply({ message: "اطلاعات واردشده با یک حساب یکتای فعال در مدرسه مطابقت ندارد یا بازیابی برای این حساب فعال نیست." }, 400);
    const account = accountMatches[0];
    if (!account?.auth_user_id) {
      return reply({ message: "اطلاعات واردشده با حساب فعال مدرسه مطابقت ندارد یا بازیابی برای این حساب فعال نیست." }, 400);
    }
    const { data: membership, error: membershipError } = await admin.from("school_memberships")
      .select("id").eq("auth_user_id", account.auth_user_id).eq("school_id", school.id)
      .eq("is_active", true).in("role", roleValues(role)).limit(1).maybeSingle();
    if (membershipError || !membership) {
      return reply({ message: "اطلاعات واردشده با حساب فعال مدرسه مطابقت ندارد یا بازیابی برای این حساب فعال نیست." }, 400);
    }

    let identityMatches = false;
    if (role === "student") {
      if (!identityValue || !childStudentCode) return reply({ message: "کد ملی و کد دانش‌آموزی ثبت‌شده را وارد کنید." }, 400);
      const { data: student, error: studentError } = await admin.from("students").select("student_code")
        .eq("tenant_school_id", school.id).eq("national_code", account.national_code).maybeSingle();
      if (studentError) return reply({ message: "بررسی پرونده دانش‌آموز انجام نشد؛ دوباره تلاش کنید." }, 503);
      identityMatches = Boolean(normalized(account.national_code) === identityValue && student?.student_code &&
        normalized(student.student_code) === childStudentCode);
    } else if (role === "parent") {
      if (!identityValue || !registeredPhone || !childStudentCode) return reply({ message: "کد ملی ولی، شماره همراه ثبت‌شده و کد دانش‌آموزی یکی از فرزندان را وارد کنید." }, 400);
      const phoneMatches = normalized(account.national_code) === identityValue && normalized(account.phone) === registeredPhone;
      const { data: links, error: linksError } = await admin.from("parent_children")
        .select("student_id").eq("parent_username", account.username).eq("tenant_school_id", school.id).limit(20);
      if (linksError) return reply({ message: "بررسی اطلاعات فرزند انجام نشد؛ دوباره تلاش کنید." }, 503);
      const studentIds = (links ?? []).map(row => row.student_id).filter((id: number) => Number.isInteger(id));
      let childMatches = false;
      if (studentIds.length) {
        const { data: children, error: childrenError } = await admin.from("students").select("student_code")
          .eq("tenant_school_id", school.id).in("id", studentIds);
        if (childrenError) return reply({ message: "بررسی اطلاعات فرزند انجام نشد؛ دوباره تلاش کنید." }, 503);
        childMatches = (children ?? []).some(row => normalized(row.student_code) === childStudentCode);
      }
      identityMatches = phoneMatches && childMatches;
    } else if (role === "teacher") {
      if (!identityValue) return reply({ message: "شماره همراه ثبت‌شده را وارد کنید." }, 400);
      identityMatches = normalized(account.phone) === identityValue && identityValue !== normalized(username);
      if (identityMatches) {
        const { data: teacher } = await admin.from("teachers").select("id")
          .eq("tenant_school_id", school.id).or("phone.eq." + account.phone + ",mobile.eq." + account.phone).limit(1).maybeSingle();
        identityMatches = Boolean(teacher);
      }
    } else {
      if (!identityValue || !registeredPhone) return reply({ message: "کد ملی و شماره همراه ثبت‌شده را وارد کنید." }, 400);
      identityMatches = normalized(account.national_code) === identityValue &&
        normalized(account.phone) === registeredPhone &&
        (identityValue !== normalized(username) || registeredPhone !== normalized(username));
    }
    if (!identityMatches) {
      return reply({ message: "اطلاعات واردشده با حساب فعال مدرسه مطابقت ندارد یا بازیابی برای این حساب فعال نیست." }, 400);
    }
    if (newPassword === username || newPassword === identityValue || newPassword === registeredPhone || newPassword === childStudentCode) {
      return reply({ message: "رمز جدید نباید با نام کاربری یا اطلاعات هویتی واردشده یکسان باشد." }, 400);
    }
    const { data: usage, error: usageError } = await admin.from("password_recovery_registry")
      .select("self_recovered_at,reservation_id").eq("auth_user_id", account.auth_user_id).maybeSingle();
    if (usageError) return reply({ message: "بررسی سهمیه بازیابی انجام نشد؛ دوباره تلاش کنید." }, 503);
    if (usage?.self_recovered_at || usage?.reservation_id) {
      return reply({ message: "سهمیه بازیابی شخصی این حساب قبلاً مصرف شده یا در حال انجام است. برای بازنشانی بعدی باید مدیر مجاز مدرسه اقدام کند." }, 409);
    }
    const reservationId = crypto.randomUUID();
    const { data: reserved, error: reserveError } = await admin.rpc("reserve_password_recovery", {
      p_auth_user_id: account.auth_user_id,
      p_tenant_school_id: school.id,
      p_reservation_id: reservationId,
    });
    if (reserveError || reserved !== true) {
      return reply({ message: "بازیابی این حساب قبلاً انجام شده یا درخواست دیگری در حال اجراست. در صورت تداوم، با مدیر مجاز مدرسه تماس بگیرید." }, 409);
    }
    const { data: authUser, error: authLookupError } = await admin.auth.admin.getUserById(account.auth_user_id);
    if (authLookupError || !authUser.user) {
      await admin.rpc("release_password_recovery", { p_auth_user_id: account.auth_user_id, p_reservation_id: reservationId });
      return reply({ message: "حساب احراز هویت پیدا نشد؛ مدیر مدرسه باید اطلاعات حساب را بررسی کند." }, 503);
    }
    const nextMetadata = {
      ...(authUser.user.app_metadata ?? {}),
      must_change_password: false,
      password_recovered_at: new Date().toISOString(),
      password_changed_at: new Date().toISOString(),
    };
    const { error: updateError } = await admin.auth.admin.updateUserById(account.auth_user_id, {
      password: newPassword,
      app_metadata: nextMetadata,
    });
    if (updateError) {
      await admin.rpc("release_password_recovery", { p_auth_user_id: account.auth_user_id, p_reservation_id: reservationId });
      return reply({ message: "ثبت رمز جدید انجام نشد؛ سهمیه بازیابی مصرف نشده است. دوباره تلاش کنید." }, 500);
    }
    const { data: completed, error: completeError } = await admin.rpc("complete_password_recovery", {
      p_auth_user_id: account.auth_user_id,
      p_reservation_id: reservationId,
    });
    if (completeError || completed !== true) {
      console.error("password recovery completion failed", JSON.stringify({ code: completeError?.code ?? null }));
      return reply({ message: "رمز تغییر کرد، اما ثبت نهایی سهمیه انجام نشد. برای جلوگیری از بازیابی دوباره، با مدیر مدرسه تماس بگیرید." }, 503);
    }
    await admin.from("password_recovery_attempts").update({ succeeded: true }).eq("id", attempt.id);
    return reply({ password_changed: true, message: "رمز عبور با موفقیت تغییر کرد. سهمیه بازیابی شخصی این حساب مصرف شد." });
  } catch (error) {
    console.error("password-recovery failed", String(error));
    return reply({ message: "سرویس بازیابی موقتاً در دسترس نیست؛ بعداً دوباره تلاش کنید." }, 503);
  }
});
