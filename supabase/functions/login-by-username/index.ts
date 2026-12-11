import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const respond = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const clean = (value: unknown) => String(value ?? "").replace(/[\u200c\u200f\u202a-\u202e]/g, "").trim();
const normalizeSchoolCode = (value: unknown) => String(value ?? "").normalize("NFKC")
  .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
  .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
  .replace(/[‐‑‒–—−]/g, "-")
  .replace(/[\s\u200b-\u200f\u202a-\u202e\u2060\ufeff]/g, "")
  .toUpperCase();
function normalizeDigits(value: string) {
  return value
    .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
    .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
}
async function findActiveSchool(admin: any, schoolCode: string) {
  const exact = await admin.from("schools").select("id,name,school_code,status")
    .eq("school_code", schoolCode).eq("status", "active").limit(2);
  if (exact.error) return { school: null, error: exact.error, ambiguous: false };
  if ((exact.data ?? []).length === 1) return { school: exact.data[0], error: null, ambiguous: false };
  if ((exact.data ?? []).length > 1) return { school: null, error: null, ambiguous: true };
  // Older school records may contain equivalent Persian digits, spacing, or dash characters.
  const active = await admin.from("schools").select("id,name,school_code,status")
    .eq("status", "active").limit(500);
  if (active.error) return { school: null, error: active.error, ambiguous: false };
  const matches = (active.data ?? []).filter((row: { school_code?: string | null }) =>
    normalizeSchoolCode(row.school_code) === schoolCode);
  return { school: matches.length === 1 ? matches[0] : null, error: null, ambiguous: matches.length > 1 };
}

function normalizePhone(value: unknown) {
  let number = normalizeDigits(clean(value)).replace(/\D/g, "");
  if (number.startsWith("0098")) number = number.slice(4);
  else if (number.startsWith("98") && number.length === 12) number = number.slice(2);
  if (number.length === 11 && number.startsWith("0")) number = number.slice(1);
  return number;
}
function usernameVariants(raw: string) {
  const original = clean(raw);
  const value = normalizeDigits(original).normalize("NFKC").replace(/ي/g, "ی").replace(/ك/g, "ک");
  const digits = value.replace(/\D/g, "");
  const variants = new Set<string>([original, value]);
  if (digits) variants.add(digits);
  if (digits.startsWith("0098") && digits.length === 14) variants.add("0" + digits.slice(4));
  if (digits.startsWith("98") && digits.length === 12) variants.add("0" + digits.slice(2));
  if (digits.startsWith("9") && digits.length === 10) variants.add("0" + digits);
  if (digits.startsWith("0") && digits.length === 11) variants.add(digits.slice(1));
  return [...variants].filter(Boolean);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return respond({ message: "درخواست نامعتبر است." }, 405);

  const body = await req.json().catch(() => ({}));
  const username = clean(body?.username);
  const password = String(body?.password ?? "");
  if (!username || !password || username.length > 160 || password.length > 1024) {
    return respond({ message: "نام کاربری و رمز عبور را کامل وارد کنید." }, 400);
  }

  const url = (Deno.env.get("SUPABASE_URL") ?? "").trim();
  // Support both the newer secret-key bundle and the legacy service-role env var.
  // Never log the key itself.
  const secretBundle = (Deno.env.get("SUPABASE_SECRET_KEYS") ?? "").trim();
  const legacyServiceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "").trim();
  let serviceKey = legacyServiceKey;
  if (secretBundle) {
    try {
      const parsed: unknown = JSON.parse(secretBundle);
      if (typeof parsed === "string") serviceKey = parsed.trim() || serviceKey;
      else if (parsed && typeof parsed === "object") {
        const bundle = parsed as Record<string, unknown>;
        const candidate = bundle.default ?? bundle.service_role ?? bundle.serviceRole ?? bundle.service_role_key;
        if (typeof candidate === "string" && candidate.trim()) serviceKey = candidate.trim();
      }
    } catch (_) {
      // A single key can be injected directly instead of as a JSON bundle.
      if (secretBundle.startsWith("sb_secret_") || secretBundle.startsWith("eyJ")) serviceKey = secretBundle;
    }
  }
  const anonKey = (Deno.env.get("SUPABASE_ANON_KEY") ?? req.headers.get("apikey") ?? "").trim();
  if (!url || !serviceKey || !anonKey) {
    console.error("login-by-username configuration missing", JSON.stringify({
      url: Boolean(url), serviceKey: Boolean(serviceKey), anonKey: Boolean(anonKey),
    }));
    return respond({ message: "سرویس ورود موقتاً در دسترس نیست." }, 503);
  }

  const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const auth = createClient(url, anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const variants = usernameVariants(username);
  const requestedRole = clean(body?.role);
  const action = clean(body?.action);
  const newPassword = String(body?.new_password ?? "");
  const schoolCode = normalizeSchoolCode(body?.school_code);
  const roleAliasesByPortal: Record<string, string[]> = {
    manager: ["manager"],
    deputy: ["executive", "educational", "cultural", "deputy", "executive_deputy", "educational_deputy", "pastoral_deputy"],
    teacher: ["teacher"], parent: ["parent"], student: ["student"],
    counselor: ["advisor", "counselor", "cultural"],
  };
  const requestedRoleAliases = roleAliasesByPortal[requestedRole] ?? [];
  let selectedSchoolId: string | null = null;

  // Resolve the selected school before looking up any school user's username.
  // This prevents cross-school username collisions and keeps phone fallbacks tenant-scoped.
  if (requestedRole) {
    if (!/^[A-Z0-9-]{3,40}$/.test(schoolCode)) {
      return respond({ message: "کد مدرسه معتبر نیست." }, 400);
    }
    const schoolLookup = await findActiveSchool(admin, schoolCode);
    const selectedSchool = schoolLookup.school;
    if (schoolLookup.error) {
      console.error("school-code lookup failed", schoolLookup.error.code);
      return respond({ message: "بررسی مدرسه انجام نشد؛ دوباره تلاش کنید." }, 503);
    }
    if (schoolLookup.ambiguous) {
      console.error("school-code lookup ambiguous", JSON.stringify({ role: requestedRole }));
      return respond({ message: "کد مدرسه در سامانه نیازمند بررسی مدیر است؛ با پشتیبانی تماس بگیرید." }, 409);
    }
    if (!selectedSchool) {
      console.warn("login-by-username rejected", JSON.stringify({ stage: "school_not_found", role: requestedRole }));
      return respond({ message: "نام کاربری یا رمز عبور صحیح نیست؛ کد مدرسه را بررسی کنید." }, 401);
    }
    selectedSchoolId = selectedSchool.id;
  }

  const emails = new Set<string>();
  const addEmails = (rows: Array<{ email?: string | null }> | null) => {
    for (const row of rows ?? []) {
      const email = clean(row.email).toLowerCase();
      if (email && email.includes("@")) emails.add(email);
    }
  };

  try {
    // Resolve account usernames on the server; never expose account emails to the client.
    let byUsernameQuery = admin.from("account_settings").select("email").in("username", variants);
    if (selectedSchoolId) byUsernameQuery = byUsernameQuery.eq("tenant_school_id", selectedSchoolId);
    if (requestedRoleAliases.length) byUsernameQuery = byUsernameQuery.in("role", requestedRoleAliases);
    const byUsername = await byUsernameQuery.limit(10);
    if (byUsername.error) throw byUsername.error;
    addEmails(byUsername.data);

    // If the username is a mobile number, support teachers whose account username
    // is still their national code and whose phone is stored in the teachers table.
    if (!emails.size && /^\d{10,14}$/.test(normalizeDigits(username).replace(/\D/g, ""))) {
      // Newer teacher accounts may have a registered phone but no national code
      // on account_settings. Match that phone directly, within the selected school.
      if (requestedRole === "teacher" && selectedSchoolId) {
        const enteredPhone = normalizePhone(username);
        const accountSettingsByPhone = await admin.from("account_settings")
          .select("email,phone").eq("tenant_school_id", selectedSchoolId)
          .in("role", requestedRoleAliases).limit(500);
        if (accountSettingsByPhone.error) throw accountSettingsByPhone.error;
        addEmails((accountSettingsByPhone.data ?? []).filter((row: { phone?: string | null }) =>
          normalizePhone(row.phone) === enteredPhone));
      }
      if (!emails.size) {
      let phoneQuery = admin.from("teachers").select("national_code").in("phone", variants);
      let mobileQuery = admin.from("teachers").select("national_code").in("mobile", variants);
      if (selectedSchoolId) {
        phoneQuery = phoneQuery.eq("tenant_school_id", selectedSchoolId);
        mobileQuery = mobileQuery.eq("tenant_school_id", selectedSchoolId);
      }
      const [byPhone, byMobile] = await Promise.all([
        phoneQuery.limit(10),
        mobileQuery.limit(10),
      ]);
      // phone/mobile are legacy aliases. If one query fails because a deployment
      // has only one of those columns, retain the successful lookup instead of
      // failing the whole login attempt.
      if (byPhone.error && byMobile.error) throw byPhone.error;
      if (byPhone.error) console.warn("login-by-username optional phone lookup failed", JSON.stringify({ code: byPhone.error.code ?? null, message: byPhone.error.message ?? null }));
      if (byMobile.error) console.warn("login-by-username optional mobile lookup failed", JSON.stringify({ code: byMobile.error.code ?? null, message: byMobile.error.message ?? null }));
      const codes = [...new Set([...(byPhone.error ? [] : byPhone.data ?? []), ...(byMobile.error ? [] : byMobile.data ?? [])]
        .map((row: { national_code?: string | null }) => clean(row.national_code)).filter(Boolean))];
      if (codes.length) {
        let byCodeQuery = admin.from("account_settings").select("email").in("national_code", codes);
        if (selectedSchoolId) byCodeQuery = byCodeQuery.eq("tenant_school_id", selectedSchoolId);
        if (requestedRoleAliases.length) byCodeQuery = byCodeQuery.in("role", requestedRoleAliases);
        const byCode = await byCodeQuery.limit(10);
        if (byCode.error) throw byCode.error;
        addEmails(byCode.data);
      }
      }
      if (!emails.size) {
        let byCodeQuery = admin.from("account_settings").select("email").in("national_code", variants);
        if (selectedSchoolId) byCodeQuery = byCodeQuery.eq("tenant_school_id", selectedSchoolId);
        if (requestedRoleAliases.length) byCodeQuery = byCodeQuery.in("role", requestedRoleAliases);
        const byCode = await byCodeQuery.limit(10);
        if (byCode.error) throw byCode.error;
        addEmails(byCode.data);
      }
    }
  } catch (error) {
    // Keep the client response generic, but expose the database/configuration
    // failure in Edge Function logs without recording credentials or PII.
    const detail = error && typeof error === "object"
      ? error as { code?: string; message?: string; details?: string; hint?: string }
      : { message: String(error ?? "unknown error") };
    console.error("login-by-username account lookup failed", JSON.stringify({
      code: detail.code ?? null,
      message: detail.message ?? "unknown error",
      details: detail.details ?? null,
      hint: detail.hint ?? null,
    }));
    return respond({ message: "بررسی حساب انجام نشد؛ کمی بعد دوباره تلاش کنید." }, 503);
  }

  // Avoid trying multiple accounts for one input, and never disclose whether a username exists.
  if (emails.size !== 1) {
    console.warn("login-by-username rejected", JSON.stringify({ stage: emails.size === 0 ? "account_not_found" : "ambiguous_account", role: requestedRole || null, candidate_count: emails.size }));
    return respond({ message: "نام کاربری یا رمز عبور صحیح نیست؛ شماره را همان‌طور که مدیر ثبت کرده وارد کنید." }, 401);
  }
  const email = [...emails][0];
  // Preserve exact password matching first. If a password consists only of digits,
  // also accept equivalent Persian/Arabic keypad digits after the exact attempt fails.
  // This covers school-issued numeric passwords for every role without rewriting
  // mixed-character passwords or trimming meaningful password whitespace.
  const normalizedPasswordDigits = normalizeDigits(password);
  const normalizedNumericPassword = /^\d+$/.test(normalizedPasswordDigits)
    ? normalizedPasswordDigits
    : null;
  let { data, error } = await auth.auth.signInWithPassword({ email, password });
  if ((error || !data.session || !data.user) &&
      normalizedNumericPassword && normalizedNumericPassword !== password) {
    ({ data, error } = await auth.auth.signInWithPassword({
      email,
      password: normalizedNumericPassword,
    }));
  }
  if (error || !data.session || !data.user) {
    console.warn("login-by-username rejected", JSON.stringify({ stage: "password_auth_failed", role: requestedRole || null, auth_error_code: error?.code ?? null }));
    return respond({ message: "نام کاربری یا رمز عبور صحیح نیست؛ شماره را همان‌طور که مدیر ثبت کرده وارد کنید." }, 401);
  }

  // Validate requested portal role against the user's school account and active membership.
  if (requestedRole) {
    const expected = requestedRoleAliases;
    if (!expected.length) return respond({ message: "نقش ورود معتبر نیست." }, 400);
    let accountRowsQuery = admin.from("account_settings")
      .select("role, tenant_school_id, national_code, username")
      .eq("email", email).eq("auth_user_id", data.user.id);
    if (selectedSchoolId) accountRowsQuery = accountRowsQuery.eq("tenant_school_id", selectedSchoolId);
    const { data: accountRows, error: accountError } = await accountRowsQuery.limit(10);
    if (accountError) {
      console.error("login-by-username role lookup failed", JSON.stringify({ code: accountError.code ?? null }));
      return respond({ message: "بررسی سطح دسترسی انجام نشد؛ دوباره تلاش کنید." }, 503);
    }
    const eligible = (accountRows ?? []).filter((account: { role?: string | null; tenant_school_id?: string | null }) =>
      expected.includes(clean(account.role)) && Boolean(account.tenant_school_id) &&
      (!selectedSchoolId || account.tenant_school_id === selectedSchoolId));
    if (!eligible.length) return respond({ message: "این حساب اجازه ورود به پنل انتخاب‌شده را ندارد." }, 403);
    const schoolIds = selectedSchoolId
      ? [selectedSchoolId]
      : [...new Set(eligible.map((account: { tenant_school_id?: string | null }) => account.tenant_school_id as string))];
    const { data: memberships, error: membershipError } = await admin
      .from("school_memberships").select("role, school_id")
      .eq("auth_user_id", data.user.id).eq("is_active", true).in("school_id", schoolIds).limit(10);
    if (membershipError) {
      console.error("login-by-username membership check failed", JSON.stringify({ code: membershipError.code ?? null }));
      return respond({ message: "بررسی عضویت مدرسه انجام نشد؛ دوباره تلاش کنید." }, 503);
    }
    if (!(memberships ?? []).some((membership: { role?: string | null; school_id?: string | null }) =>
      expected.includes(clean(membership.role)) && (!selectedSchoolId || membership.school_id === selectedSchoolId))) {
      return respond({ message: "عضویت فعال برای این پنل ثبت نشده است." }, 403);
    }
  }

  // Enforce the first-login password change at the authentication boundary.
  // This prevents clients from bypassing the portal wrapper and receiving a JWT.
  let initialAccountQuery = admin.from("account_settings")
    .select("role, tenant_school_id, national_code, username")
    .eq("email", email).eq("auth_user_id", data.user.id);
  if (selectedSchoolId) initialAccountQuery = initialAccountQuery.eq("tenant_school_id", selectedSchoolId);
  const initialAccounts = await initialAccountQuery.limit(20);
  if (initialAccounts.error) {
    console.error("login-by-username initial-password lookup failed", initialAccounts.error.code);
    return respond({ message: "بررسی وضعیت امنیتی حساب انجام نشد؛ دوباره تلاش کنید." }, 503);
  }
  const initialAccount = requestedRole
    ? (initialAccounts.data ?? []).find((row: { role?: string | null }) => requestedRoleAliases.includes(clean(row.role))) ?? null
    : (initialAccounts.data ?? [])[0] ?? null;
  const account = { data: initialAccount };
  const mustChange = data.user.app_metadata?.must_change_password === true;
  const accountRole = clean(account.data?.role).toLowerCase();

  // Students and parents use the same simple school-issued credential flow as
  // teachers: after the exact password and selected-school membership have
  // already been verified, an old forced-reset marker must not block entry.
  // Clear the marker server-side so parent RLS helpers also unlock the account.
  if (mustChange && ["student", "parent"].includes(accountRole) &&
      requestedRole === accountRole) {
    const nextAppMetadata = {
      ...(data.user.app_metadata ?? {}),
      must_change_password: false,
      password_changed_at: new Date().toISOString(),
    };
    const { error: metadataError } = await admin.auth.admin.updateUserById(data.user.id, {
      app_metadata: nextAppMetadata,
    });
    if (metadataError) {
      console.error("student/parent first-login marker clear failed", JSON.stringify({
        role: accountRole, code: metadataError.code ?? null,
      }));
      return respond({ message: "ورود تأیید شد، اما فعال‌سازی دسترسی حساب کامل نشد؛ دوباره تلاش کنید." }, 503);
    }
    data.user.app_metadata = nextAppMetadata;
  }

  // Initial password rotation remains optional for students, parents and teachers.
  if (mustChange && !["student", "parent", "teacher"].includes(accountRole)) {
    if (accountRole === "manager" && requestedRole === "manager") {
      if (action !== "change_manager_initial_password") return respond({ message: "برای نخستین ورود مدیر، ابتدا باید رمز اولیه تغییر کند.", must_change_password: true }, 428);
      if (newPassword.length < 10 || newPassword.length > 128 || newPassword === clean(account.data?.username)) return respond({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با نام کاربری یکسان نباشد." }, 400);
      const school = await admin.from("schools").select("school_code,status").eq("id", selectedSchoolId).maybeSingle();
      if (school.error || !school.data || school.data.status !== "active" || normalizeSchoolCode(school.data.school_code) !== schoolCode) {
        console.error("manager initial password school validation failed", JSON.stringify({ schoolLookupFailed: Boolean(school.error), schoolFound: Boolean(school.data), schoolActive: school.data?.status === "active", schoolCodeMatches: normalizeSchoolCode(school.data?.school_code) === schoolCode }));
        return respond({ message: "مدرسه انتخاب‌شده معتبر یا فعال نیست؛ کد مدرسه را بررسی کنید." }, 403);
      }
      // Active manager membership is the authorization source. A manager may be
      // granted access without being the school's original owner account.
      const membership = await admin.from("school_memberships").select("id").eq("school_id", selectedSchoolId).eq("auth_user_id", data.user.id).eq("role", "manager").eq("is_active", true).maybeSingle();
      if (membership.error || !membership.data) return respond({ message: "عضویت فعال مدیر در این مدرسه تأیید نشد." }, 403);
      const nextAppMetadata = { ...(data.user.app_metadata ?? {}), must_change_password: false, password_changed_at: new Date().toISOString() };
      const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, { password: newPassword, app_metadata: nextAppMetadata });
      if (updateError) { console.error("manager initial password update failed", updateError.message); return respond({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500); }
      return respond({ password_changed: true, message: "رمز اولیه مدیر تغییر کرد. اکنون با رمز جدید وارد شوید." });
    }
    if (accountRole === "student" && requestedRole === "student") {
      if (action !== "change_student_initial_password") {
        return respond({ message: "برای نخستین ورود دانش‌آموز، ابتدا باید رمز اولیه تغییر کند.", must_change_password: true }, 428);
      }
      const digits = (value: unknown) => String(value ?? "")
        .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
        .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
      const nationalCode = digits(account.data?.national_code).trim();
      if (!/^\d{10}$/.test(nationalCode) || digits(account.data?.username).trim() !== nationalCode) {
        return respond({ message: "کد ملی حساب دانش‌آموز معتبر نیست؛ با مدیر مدرسه تماس بگیرید." }, 409);
      }
      if (newPassword.length < 10 || newPassword.length > 128 || digits(newPassword).trim() === nationalCode) {
        return respond({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با کد ملی یکسان نباشد." }, 400);
      }
      const schoolCode = normalizeSchoolCode(body?.school_code);
      if (!/^[A-Z0-9-]{3,40}$/.test(schoolCode)) return respond({ message: "کد مدرسه معتبر نیست." }, 400);
      const school = await admin.from("schools").select("school_code,status")
        .eq("id", account.data?.tenant_school_id).maybeSingle();
      if (school.error || !school.data || school.data.status !== "active" ||
          normalizeSchoolCode(school.data.school_code) !== schoolCode) {
        return respond({ message: "کد مدرسه با حساب دانش‌آموز مطابقت ندارد." }, 403);
      }
      const nextAppMetadata = { ...(data.user.app_metadata ?? {}), must_change_password: false, password_changed_at: new Date().toISOString() };
      const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, {
        password: newPassword, app_metadata: nextAppMetadata,
      });
      if (updateError) {
        console.error("student initial password update failed", updateError.message);
        return respond({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500);
      }
      return respond({ password_changed: true, message: "رمز عبور دانش‌آموز با موفقیت تغییر کرد. اکنون با رمز جدید وارد شوید." });
    }
    if (accountRole === "teacher" && requestedRole === "teacher") {
      if (action !== "change_teacher_initial_password") {
        return respond({ message: "برای نخستین ورود دبیر، ابتدا باید رمز اولیه تغییر کند.", must_change_password: true }, 428);
      }
      const schoolCode = normalizeSchoolCode(body?.school_code);
      if (!/^[A-Z0-9-]{3,40}$/.test(schoolCode)) return respond({ message: "کد مدرسه معتبر نیست." }, 400);
      const school = await admin.from("schools").select("id,school_code,status")
        .eq("id", account.data?.tenant_school_id).maybeSingle();
      if (school.error || !school.data || school.data.status !== "active" ||
          normalizeSchoolCode(school.data.school_code) !== schoolCode) {
        return respond({ message: "کد مدرسه با حساب دبیر مطابقت ندارد." }, 403);
      }
      const membership = await admin.from("school_memberships").select("id")
        .eq("auth_user_id", data.user.id).eq("school_id", school.data.id).eq("role", "teacher").eq("is_active", true).maybeSingle();
      if (membership.error || !membership.data) return respond({ message: "عضویت فعال دبیر در این مدرسه تأیید نشد." }, 403);
      if (newPassword.length < 10 || newPassword.length > 128 ||
          newPassword === clean(account.data?.username)) {
        return respond({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با نام کاربری یکسان نباشد." }, 400);
      }
      const nextAppMetadata = { ...(data.user.app_metadata ?? {}), must_change_password: false, password_changed_at: new Date().toISOString() };
      const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, {
        password: newPassword, app_metadata: nextAppMetadata,
      });
      if (updateError) {
        console.error("teacher initial password update failed", updateError.message);
        return respond({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500);
      }
      return respond({ password_changed: true, message: "رمز عبور دبیر تغییر کرد. اکنون با رمز جدید وارد شوید." });
    }
    if (["executive", "educational", "cultural", "deputy", "executive_deputy", "educational_deputy"].includes(accountRole) && requestedRole === "deputy") {
      if (action !== "change_deputy_initial_password") {
        return respond({ message: "برای نخستین ورود معاونت، ابتدا باید رمز عبور اولیه را تغییر دهید.", must_change_password: true }, 428);
      }
      if (!selectedSchoolId) return respond({ message: "مدرسه انتخاب‌شده برای تغییر رمز مشخص نیست." }, 400);
      if (newPassword.length < 10 || newPassword.length > 128 ||
          newPassword === clean(account.data?.username)) {
        return respond({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با نام کاربری یکسان نباشد." }, 400);
      }
      const deputyRoles = ["executive", "educational", "cultural", "deputy", "executive_deputy", "educational_deputy", "pastoral_deputy"];
      const membership = await admin.from("school_memberships").select("id")
        .eq("school_id", selectedSchoolId).eq("auth_user_id", data.user.id)
        .in("role", deputyRoles).eq("is_active", true).limit(1).maybeSingle();
      if (membership.error || !membership.data) {
        return respond({ message: "عضویت فعال معاونت در این مدرسه تأیید نشد." }, 403);
      }
      const nextAppMetadata = { ...(data.user.app_metadata ?? {}), must_change_password: false, password_changed_at: new Date().toISOString() };
      const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, {
        password: newPassword, app_metadata: nextAppMetadata,
      });
      if (updateError) {
        console.error("deputy initial password update failed", updateError.message);
        return respond({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500);
      }
      return respond({ password_changed: true, message: "رمز اولیه معاونت تغییر کرد. اکنون با رمز جدید وارد شوید." });
    }
    if (accountRole === "advisor" && requestedRole === "counselor") {
      if (action !== "change_counselor_initial_password") {
        return respond({ message: "برای نخستین ورود مشاور، ابتدا باید رمز عبور اولیه را تغییر دهید.", must_change_password: true }, 428);
      }
      if (newPassword.length < 10 || newPassword.length > 128 || newPassword === clean(account.data?.username)) {
        return respond({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با نام کاربری یکسان نباشد." }, 400);
      }
      const schoolCode = normalizeSchoolCode(body?.school_code);
      if (!/^[A-Z0-9-]{3,40}$/.test(schoolCode)) return respond({ message: "کد مدرسه معتبر نیست." }, 400);
      const school = await admin.from("schools").select("id,school_code,status").eq("id", account.data?.tenant_school_id).maybeSingle();
      if (school.error || !school.data || school.data.status !== "active" || normalizeSchoolCode(school.data.school_code) !== schoolCode) {
        return respond({ message: "کد مدرسه با حساب مشاور مطابقت ندارد." }, 403);
      }
      const membership = await admin.from("school_memberships").select("id")
        .eq("auth_user_id", data.user.id).eq("school_id", school.data.id).eq("role", "advisor").eq("is_active", true).maybeSingle();
      if (membership.error || !membership.data) return respond({ message: "عضویت فعال مشاور در این مدرسه تأیید نشد." }, 403);
      const nextAppMetadata = { ...(data.user.app_metadata ?? {}), must_change_password: false, password_changed_at: new Date().toISOString() };
      const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, { password: newPassword, app_metadata: nextAppMetadata });
      if (updateError) { console.error("counselor initial password update failed", updateError.message); return respond({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500); }
      return respond({ password_changed: true, message: "رمز عبور مشاور تغییر کرد. اکنون با رمز جدید وارد شوید." });
    }
    if (accountRole !== "parent" || requestedRole !== "parent") {
      return respond({ message: "برای ادامه، ابتدا باید رمز عبور اولیه حساب تغییر کند.", must_change_password: true }, 428);
    }
    if (action !== "change_parent_initial_password") {
      return respond({ message: "برای نخستین ورود، ابتدا باید رمز عبور اولیه را تغییر دهید.", must_change_password: true }, 428);
    }
    const digits = (value: unknown) => String(value ?? "")
      .replace(/[۰-۹]/g, d => String("۰۱۲۳۴۵۶۷۸۹".indexOf(d)))
      .replace(/[٠-٩]/g, d => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)));
    const nationalCode = digits(account.data?.national_code).trim();
    if (!/^\d{10}$/.test(nationalCode) || digits(account.data?.username).trim() !== nationalCode) {
      return respond({ message: "کد ملی حساب ولی معتبر نیست؛ با مدیر مدرسه تماس بگیرید." }, 409);
    }
    if (newPassword.length < 10 || newPassword.length > 128 || digits(newPassword).trim() === nationalCode) {
      return respond({ message: "رمز جدید باید حداقل ۱۰ نویسه داشته باشد و با کد ملی یکسان نباشد." }, 400);
    }
    const parentSchoolCode = normalizeSchoolCode(body?.school_code);
    if (!/^[A-Z0-9-]{3,40}$/.test(parentSchoolCode)) {
      return respond({ message: "کد مدرسه معتبر نیست." }, 400);
    }
    const school = await admin.from("schools").select("school_code,status")
      .eq("id", account.data?.tenant_school_id).maybeSingle();
    if (school.error || !school.data || school.data.status !== "active" ||
        normalizeSchoolCode(school.data.school_code) !== parentSchoolCode) {
      return respond({ message: "کد مدرسه با حساب کاربری مطابقت ندارد." }, 403);
    }
    const nextAppMetadata = {
      ...(data.user.app_metadata ?? {}),
      must_change_password: false,
      password_changed_at: new Date().toISOString(),
    };
    const { error: updateError } = await admin.auth.admin.updateUserById(data.user.id, {
      password: newPassword,
      app_metadata: nextAppMetadata,
    });
    if (updateError) {
      console.error("login-by-username initial password update failed", updateError.message);
      return respond({ message: "ثبت رمز جدید انجام نشد؛ دوباره تلاش کنید." }, 500);
    }
    return respond({ password_changed: true, message: "رمز عبور با موفقیت تغییر کرد. اکنون با رمز جدید وارد شوید." });
  }
  if (action === "change_parent_initial_password") {
    return respond({ message: "برای این حساب تغییر رمز اولیه اجباری ثبت نشده است." }, 409);
  }
  return respond({ session: data.session, user: data.user });
});
