import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (v: unknown) => String(v ?? "").normalize("NFKC").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const digits = (v: unknown) => clean(v).replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d))).replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
const normalized = (v: unknown) => digits(v).replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").replace(/ي/g, "ی").replace(/ك/g, "ک").toLowerCase();
const normalizeNationalCode = (v: unknown) => digits(v).replace(/\D/g, "");
const normalizeSchoolCode = (v: unknown) => digits(v).replace(/[‐‑‒–—−]/g, "-").replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "").toUpperCase();
const normalizePhone = (v: unknown) => {
  let n = digits(v).replace(/\D/g, "");
  if (n.startsWith("0098")) n = n.slice(4);
  else if (n.startsWith("98") && n.length === 12) n = n.slice(2);
  if (n.length === 11 && n.startsWith("0")) n = n.slice(1);
  return n;
};
function usernameVariants(raw: string) {
  const original = clean(raw);
  const value = digits(original);
  const number = value.replace(/\D/g, "");
  // Preserve the stored representation as well as normalized Persian/Arabic digits.
  const variants = new Set<string>([original, value]);
  if (number) variants.add(number);
  if (number.startsWith("98") && number.length === 12) variants.add("0" + number.slice(2));
  if (number.startsWith("9") && number.length === 10) variants.add("0" + number);
  if (number.startsWith("0") && number.length === 11) variants.add(number.slice(1));
  return [...variants].filter(Boolean);
}
async function findRecoverySchool(admin: any, schoolCode: string) {
  const exact = await admin.from("schools").select("id,status,school_code")
    .eq("school_code", schoolCode).limit(2);
  if (exact.error) return { school: null, error: exact.error, ambiguous: false };
  if ((exact.data ?? []).length === 1) return { school: exact.data[0], error: null, ambiguous: false };
  if ((exact.data ?? []).length > 1) return { school: null, error: null, ambiguous: true };
  // Match legacy school-code representations without crossing school tenants.
  const active = await admin.from("schools").select("id,status,school_code")
    .eq("status", "active").limit(500);
  if (active.error) return { school: null, error: active.error, ambiguous: false };
  const matches = (active.data ?? []).filter((row: { school_code?: string | null }) =>
    normalizeSchoolCode(row.school_code) === schoolCode);
  return { school: matches.length === 1 ? matches[0] : null, error: null, ambiguous: matches.length > 1 };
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
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, "0")).join("");
}
const roles: Record<string, string[]> = {
  manager: ["manager"],
  deputy: ["executive", "educational", "cultural", "deputy", "executive_deputy", "educational_deputy", "pastoral_deputy"],
  teacher: ["teacher"],
  student: ["student"],
  parent: ["parent"],
  counselor: ["advisor", "counselor", "cultural"],
};
function genericFailure() {
  return reply({
    message: "اطلاعات واردشده با پرونده حساب مطابقت ندارد یا بازیابی شخصی برای این حساب فعال نیست. اطلاعات پرونده را از مدرسه تکمیل کنید یا از مدیر مجاز بخواهید رمز را بازنشانی کند.",
  }, 400);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return reply({ message: "درخواست نامعتبر است." }, 405);
  const body = await req.json().catch(() => ({}));
  const action = clean(body?.action);
  if (action !== "self_recover" && action !== "manager_reset") return reply({ message: "درخواست بازیابی معتبر نیست." }, 400);
  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "").trim();
  const key = serviceKey();
  if (!url || !anonKey || !key) return reply({ message: "سرویس بازیابی موقتاً در دسترس نیست." }, 503);
  const admin = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  try {
    if (action === "manager_reset") {
      const accessToken = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
      const authClient = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
      const { data: authData, error: authError } = await authClient.auth.getUser(accessToken);
      const actorId = authData.user?.id;
      if (authError || !actorId) return reply({ message: "برای بازنشانی مدیریتی، ابتدا با حساب مدیر مدرسه وارد شوید." }, 401);

      const schoolId = clean(body?.school_id);
      const targetUsername = clean(body?.target_username);
      const targetRole = clean(body?.target_role);
      const newPassword = String(body?.new_password ?? "");
      const targetRoleValues = roles[targetRole];
      if (!schoolId || !targetUsername || !targetRoleValues ||
          newPassword.length < 10 || newPassword.length > 128 || newPassword === targetUsername) {
        return reply({ message: "اطلاعات بازنشانی مدیریتی کامل یا معتبر نیست." }, 400);
      }
      const { data: school, error: schoolError } = await admin.from("schools")
        .select("id,status").eq("id", schoolId).maybeSingle();
      if (schoolError || !school || school.status !== "active") return reply({ message: "مدرسه فعال و معتبر نیست." }, 403);

      const { data: managers, error: managerError } = await admin.from("account_settings")
        .select("auth_user_id").eq("auth_user_id", actorId)
        .eq("tenant_school_id", school.id).eq("role", "manager").limit(2);
      if (managerError || !managers || managers.length !== 1) return reply({ message: "این حساب مدیر مجاز همین مدرسه نیست." }, 403);
      const { data: managerMembership, error: managerMembershipError } = await admin.from("school_memberships")
        .select("id").eq("auth_user_id", actorId).eq("school_id", school.id)
        .eq("role", "manager").eq("is_active", true).maybeSingle();
      if (managerMembershipError || !managerMembership) return reply({ message: "عضویت فعال مدیر در این مدرسه تأیید نشد." }, 403);

      const { data: targetRows, error: targetError } = await admin.from("account_settings")
        .select("username,role,auth_user_id,tenant_school_id")
        .in("username", usernameVariants(targetUsername)).eq("tenant_school_id", school.id).limit(10);
      if (targetError) return reply({ message: "بررسی حساب مقصد انجام نشد؛ دوباره تلاش کنید." }, 503);
      const matches = (targetRows ?? []).filter(row =>
        targetRoleValues.includes(clean(row.role).toLowerCase()) && row.auth_user_id);
      if (matches.length !== 1) return reply({ message: "حساب مقصد یکتا در همین مدرسه پیدا نشد؛ نقش و نام کاربری را بررسی کنید." }, 404);
      const target = matches[0];
      if (target.auth_user_id === actorId) return reply({ message: "مدیر نمی‌تواند از این بخش رمز حساب خودش را بازنشانی کند." }, 400);

      const membershipRoles = targetRole === "deputy" ? [...targetRoleValues, "deputy"] : targetRoleValues;
      const { data: targetMembership, error: targetMembershipError } = await admin.from("school_memberships")
        .select("id").eq("auth_user_id", target.auth_user_id).eq("school_id", school.id)
        .eq("is_active", true).in("role", membershipRoles).limit(1).maybeSingle();
      if (targetMembershipError || !targetMembership) return reply({ message: "عضویت فعال حساب مقصد در همین مدرسه تأیید نشد." }, 403);

      const { data: audit, error: auditError } = await admin.from("password_recovery_manager_audit")
        .insert({
          tenant_school_id: school.id, actor_auth_user_id: actorId,
          target_auth_user_id: target.auth_user_id, target_role: clean(target.role), outcome: "started",
        }).select("id").single();
      if (auditError || !audit) return reply({ message: "ثبت رویداد امنیتی انجام نشد؛ بازنشانی متوقف شد." }, 503);

      const { data: targetAuth, error: targetAuthError } = await admin.auth.admin.getUserById(target.auth_user_id);
      if (targetAuthError || !targetAuth.user) {
        await admin.from("password_recovery_manager_audit").update({ outcome: "failed", completed_at: new Date().toISOString() }).eq("id", audit.id);
        return reply({ message: "حساب مقصد در سرویس احراز هویت پیدا نشد." }, 404);
      }
      const nextMetadata = {
        ...(targetAuth.user.app_metadata ?? {}),
        must_change_password: false,
        password_changed_at: new Date().toISOString(),
        password_reset_by_manager_at: new Date().toISOString(),
      };
      const { error: resetError } = await admin.auth.admin.updateUserById(target.auth_user_id, {
        password: newPassword, app_metadata: nextMetadata,
      });
      if (resetError) {
        await admin.from("password_recovery_manager_audit").update({ outcome: "failed", completed_at: new Date().toISOString() }).eq("id", audit.id);
        console.error("manager password reset failed", resetError.message);
        return reply({ message: "بازنشانی رمز انجام نشد؛ دوباره تلاش کنید." }, 500);
      }
      const { error: auditFinishError } = await admin.from("password_recovery_manager_audit")
        .update({ outcome: "succeeded", completed_at: new Date().toISOString() }).eq("id", audit.id);
      if (auditFinishError) console.error("manager password audit finalization failed", auditFinishError.code);
      return reply({ password_changed: true, message: "رمز حساب با موفقیت توسط مدیر مجاز مدرسه بازنشانی شد و عملیات ثبت گردید." });
    }

    if (action !== "self_recover") return reply({ message: "درخواست بازیابی معتبر نیست." }, 400);
    const username = clean(body?.username);
    const role = clean(body?.role);
    const schoolCode = normalizeSchoolCode(body?.school_code);
    const identityValue = normalized(body?.identity_value);
    const registeredPhone = normalizePhone(body?.registered_phone);
    const secondaryIdentity = normalized(body?.secondary_identity_value ?? body?.registered_phone);
    const childStudentCode = normalized(body?.child_student_code);
    const newPassword = String(body?.new_password ?? "");
    const allowedRoles = roles[role];
    if (!username || username.length > 160 || !allowedRoles ||
        !/^[A-Z0-9-]{3,40}$/.test(schoolCode) ||
        newPassword.length < 10 || newPassword.length > 128 || newPassword === username) {
      return reply({ message: "اطلاعات بازیابی کامل یا معتبر نیست." }, 400);
    }

    const ip = clean(req.headers.get("cf-connecting-ip") ||
      req.headers.get("x-real-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "unknown");
    const lookupHash = await sha256(key + "|" + [schoolCode, role, normalized(username)].join("|"));
    const ipHash = await sha256(key + "|" + ip);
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

    const schoolLookup = await findRecoverySchool(admin, schoolCode);
    if (schoolLookup.error) return reply({ message: "بررسی مدرسه برای بازیابی انجام نشد؛ دوباره تلاش کنید." }, 503);
    if (schoolLookup.ambiguous) return genericFailure();
    const school = schoolLookup.school;
    if (!school || school.status !== "active") return genericFailure();

    const { data: accounts, error: accountError } = await admin.from("account_settings")
      .select("username,national_code,phone,role,auth_user_id,tenant_school_id")
      .in("username", usernameVariants(username)).eq("tenant_school_id", school.id).limit(10);
    if (accountError) return reply({ message: "بررسی حساب انجام نشد؛ دوباره تلاش کنید." }, 503);
    const accountMatches = (accounts ?? []).filter(row =>
      allowedRoles.includes(clean(row.role).toLowerCase()) && row.auth_user_id);
    if (accountMatches.length !== 1) return genericFailure();
    const account = accountMatches[0];

    const { data: membership, error: membershipError } = await admin.from("school_memberships")
      .select("id").eq("auth_user_id", account.auth_user_id).eq("school_id", school.id)
      .eq("is_active", true).in("role", allowedRoles).limit(1).maybeSingle();
    if (membershipError || !membership) return genericFailure();

    let identityMatches = false;
    if (role === "student") {
      const enteredNationalCode = normalizeNationalCode(identityValue);
      const accountNationalCode = normalizeNationalCode(account.national_code);
      if (!enteredNationalCode || accountNationalCode !== enteredNationalCode) return genericFailure();
      const { data: students, error: studentError } = await admin.from("students")
        .select("id,national_code").eq("tenant_school_id", school.id).limit(5000);
      if (studentError) return reply({ message: "بررسی پرونده دانش‌آموز انجام نشد؛ دوباره تلاش کنید." }, 503);
      identityMatches = (students ?? []).filter((row: { national_code: string | null }) =>
        normalizeNationalCode(row.national_code) === accountNationalCode).length === 1;
    } else if (role === "parent") {
      if (!identityValue || !childStudentCode ||
          normalizeNationalCode(account.national_code) !== normalizeNationalCode(identityValue)) return genericFailure();
      const { data: links, error: linksError } = await admin.from("parent_children")
        .select("student_id").eq("parent_username", account.username)
        .eq("tenant_school_id", school.id).limit(50);
      if (linksError) return reply({ message: "بررسی ارتباط ولی و دانش‌آموز انجام نشد؛ دوباره تلاش کنید." }, 503);
      const ids = [...new Set((links ?? []).map((row: { student_id: number }) => row.student_id))];
      if (ids.length) {
        const { data: children, error: childrenError } = await admin.from("students")
          .select("national_code").eq("tenant_school_id", school.id).in("id", ids).limit(50);
        if (childrenError) return reply({ message: "بررسی پرونده فرزند انجام نشد؛ دوباره تلاش کنید." }, 503);
        identityMatches = (children ?? []).some((row: { national_code: string | null }) =>
          normalized(row.national_code) === childStudentCode);
      }
    } else if (role === "teacher") {
      if (!identityValue) return genericFailure();
      const phoneValue = normalizePhone(identityValue);
      if (!phoneValue || normalizePhone(account.phone) !== phoneValue) return genericFailure();
      const { data: teachers, error: teacherError } = await admin.from("teachers")
        .select("phone,mobile").eq("tenant_school_id", school.id).limit(500);
      if (teacherError) return reply({ message: "بررسی پرونده دبیر انجام نشد؛ دوباره تلاش کنید." }, 503);
      const matchingTeachers = (teachers ?? []).filter((teacher: { phone: string | null; mobile: string | null }) =>
        normalizePhone(teacher.phone) === phoneValue || normalizePhone(teacher.mobile) === phoneValue);
      identityMatches = matchingTeachers.length === 1;
    } else if (role === "manager" || role === "deputy") {
      const nationalCodeValue = normalizeNationalCode(identityValue);
      const phoneValue = normalizePhone(registeredPhone);
      if (!nationalCodeValue || nationalCodeValue !== normalizeNationalCode(account.national_code) ||
          !phoneValue || normalizePhone(account.phone) !== phoneValue) return genericFailure();
      const { data: staffRows, error: staffError } = await admin.from("staff")
        .select("role,national_code,phone").eq("tenant_school_id", school.id).limit(500);
      if (staffError) return reply({ message: "بررسی پرونده مدیریتی انجام نشد؛ دوباره تلاش کنید." }, 503);
      const acceptedStaffRoles = role === "manager"
        ? ["مدیر", "مدیر مدرسه"]
        : ["معاون آموزشی", "معاون اجرایی", "معاون پرورشی", "معاونت"];
      const matchingStaff = (staffRows ?? []).filter((row: { role: string | null; national_code: string | null; phone: string | null }) =>
        acceptedStaffRoles.includes(clean(row.role)) &&
        normalizeNationalCode(row.national_code) === normalizeNationalCode(account.national_code) &&
        (!normalizePhone(row.phone) || normalizePhone(row.phone) === phoneValue));
      identityMatches = matchingStaff.length === 1;
    } else {
      if (!identityValue || !registeredPhone ||
          normalized(account.national_code) !== identityValue ||
          normalizePhone(account.phone) !== registeredPhone) return genericFailure();
      identityMatches = true;
    }
    if (!identityMatches) return genericFailure();
    const normalizedNewPassword = normalized(newPassword);
    if (normalizedNewPassword === identityValue ||
        (registeredPhone && normalizePhone(newPassword) === registeredPhone) ||
        (secondaryIdentity && normalizedNewPassword === secondaryIdentity) ||
        (childStudentCode && normalizedNewPassword === childStudentCode)) {
      return reply({ message: "رمز جدید نباید با اطلاعات هویتی واردشده یکسان باشد." }, 400);
    }

    const { data: registry, error: registryError } = await admin.from("password_recovery_registry")
      .select("self_recovered_at,reservation_id").eq("auth_user_id", account.auth_user_id).maybeSingle();
    if (registryError) return reply({ message: "بررسی سهمیه بازیابی انجام نشد؛ دوباره تلاش کنید." }, 503);
    if (registry?.self_recovered_at || registry?.reservation_id) {
      return reply({ message: "سهمیه بازیابی شخصی این حساب قبلاً مصرف شده یا درخواست دیگری در حال اجراست. برای بازنشانی بعدی از مدیر مجاز مدرسه کمک بگیرید." }, 409);
    }

    const reservationId = crypto.randomUUID();
    const { data: reserved, error: reserveError } = await admin.rpc("reserve_password_recovery", {
      p_auth_user_id: account.auth_user_id, p_tenant_school_id: school.id, p_reservation_id: reservationId,
    });
    if (reserveError || reserved !== true) {
      return reply({ message: "بازیابی این حساب قبلاً انجام شده یا درخواست دیگری در حال اجراست." }, 409);
    }

    const { data: audit, error: auditStartError } = await admin.from("password_recovery_audit")
      .insert({
        school_id: school.id, actor_auth_user_id: account.auth_user_id,
        target_auth_user_id: account.auth_user_id, action: "self_recovery",
        actor_role: clean(account.role), target_role: clean(account.role), outcome: "initiated",
      }).select("id").single();
    if (auditStartError || !audit) {
      await admin.rpc("release_password_recovery", { p_auth_user_id: account.auth_user_id, p_reservation_id: reservationId });
      return reply({ message: "ثبت سابقه امنیتی انجام نشد؛ رمز تغییر نکرده است." }, 503);
    }

    const { data: authUser, error: authLookupError } = await admin.auth.admin.getUserById(account.auth_user_id);
    if (authLookupError || !authUser.user) {
      await admin.rpc("release_password_recovery", { p_auth_user_id: account.auth_user_id, p_reservation_id: reservationId });
      await admin.from("password_recovery_audit").update({ outcome: "failed" }).eq("id", audit.id);
      return reply({ message: "حساب احراز هویت پیدا نشد؛ مدیر مدرسه باید اطلاعات حساب را بررسی کند." }, 503);
    }
    const nextMetadata = {
      ...(authUser.user.app_metadata ?? {}), must_change_password: false,
      password_recovered_at: new Date().toISOString(), password_changed_at: new Date().toISOString(),
    };
    const { error: updateError } = await admin.auth.admin.updateUserById(account.auth_user_id, {
      password: newPassword, app_metadata: nextMetadata,
    });
    if (updateError) {
      await admin.rpc("release_password_recovery", { p_auth_user_id: account.auth_user_id, p_reservation_id: reservationId });
      await admin.from("password_recovery_audit").update({ outcome: "failed" }).eq("id", audit.id);
      console.error("self password recovery update failed", updateError.message);
      return reply({ message: "ثبت رمز جدید انجام نشد؛ سهمیه بازیابی مصرف نشده است. دوباره تلاش کنید." }, 500);
    }

    const { data: completed, error: completeError } = await admin.rpc("complete_password_recovery", {
      p_auth_user_id: account.auth_user_id, p_reservation_id: reservationId,
    });
    if (completeError || completed !== true) {
      console.error("password recovery completion failed", completeError?.code ?? "not completed");
      return reply({ message: "رمز تغییر کرد، اما ثبت نهایی سهمیه با مشکل روبه‌رو شد. برای جلوگیری از بازیابی دوباره، با مدیر مدرسه تماس بگیرید." }, 503);
    }
    const { error: auditFinishError } = await admin.from("password_recovery_audit")
      .update({ outcome: "succeeded" }).eq("id", audit.id);
    if (auditFinishError) console.error("self recovery audit finalization failed", auditFinishError.code);
    await admin.from("password_recovery_attempts").update({ succeeded: true }).eq("id", attempt.id);
    return reply({ password_changed: true, message: "رمز عبور با موفقیت تغییر کرد. سهمیه بازیابی شخصی این حساب برای همیشه مصرف شد." });
  } catch (error) {
    console.error("password-recovery failed", String(error));
    return reply({ message: "سرویس بازیابی موقتاً در دسترس نیست؛ بعداً دوباره تلاش کنید." }, 503);
  }
});
