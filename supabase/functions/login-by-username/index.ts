import { createClient } from "npm:@supabase/supabase-js@2";
import { resolveTrustedClassroomGroup } from "../_shared/classroom-provider-routing.mjs";
import { getTrustedClientIp } from "../_shared/auth-ip-forwarding.mjs";
import { clearLegacyPasswordMarker } from "../_shared/legacy-password-marker-cleanup.mjs";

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
function normalizeNationalCode(value: unknown) {
  return normalizeDigits(clean(value)).replace(/\D/g, "");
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

  const requestId = crypto.randomUUID();
  const requestStartedAt = performance.now();
  let stageStartedAt = requestStartedAt;
  let authIpMode = "function_egress_ip";
  const logPerf = (stage: string) => {
    const now = performance.now();
    console.info("login_perf", JSON.stringify({
      stage,
      request_id: requestId,
      duration_ms: Math.round(now - stageStartedAt),
      elapsed_ms: Math.round(now - requestStartedAt),
      auth_ip_mode: authIpMode,
    }));
    stageStartedAt = now;
  };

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

  // Supabase Auth rate-limits /auth/v1/token by source IP. When explicitly
  // enabled, forward only the Cloudflare gateway's client-IP header and only
  // with a modern sb_secret_ key. Otherwise preserve the existing anon-key path.
  const authIpForwardingEnabled = Deno.env.get("SUPABASE_AUTH_IP_FORWARDING_ENABLED") === "true";
  const trustedClientIp = authIpForwardingEnabled ? getTrustedClientIp(req.headers) : null;
  const useForwardedAuthIp = Boolean(authIpForwardingEnabled && trustedClientIp && serviceKey.startsWith("sb_secret_"));
  const authClientOptions: any = {
    auth: { persistSession: false, autoRefreshToken: false },
  };
  if (useForwardedAuthIp) {
    authClientOptions.global = {
      headers: { "Sb-Forwarded-For": trustedClientIp as string },
    };
    authIpMode = "forwarded_client_ip";
  } else if (authIpForwardingEnabled) {
    console.warn("login_auth_ip_forwarding_unavailable", JSON.stringify({
      reason: !trustedClientIp ? "trusted_client_ip_missing" : "secret_api_key_required",
    }));
  }
  const auth = createClient(url, useForwardedAuthIp ? serviceKey : anonKey, authClientOptions);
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
  let selectedSchool: { id: string; name: string; school_code: string; status: string } | null = null;
  const requireActiveSubscription = body?.require_active_subscription === true;
  // The legacy school-portal-login wrapper performs this cleanup itself; direct portal
  // requests clean the marker here after every authorization check has succeeded.
  const deferLegacyPasswordMarkerCleanup = body?.defer_legacy_password_marker_cleanup === true;

  // Validate the school code before starting the parallel school/account lookup.
  if (requestedRole && !/^[A-Z0-9-]{3,40}$/.test(schoolCode)) {
    return respond({ message: "کد مدرسه معتبر نیست." }, 400);
  }

  const emails = new Set<string>();
  const accountCandidates: Array<Record<string, any>> = [];
  const addAccounts = (rows: Array<Record<string, any>> | null, tenantSchoolId = selectedSchoolId) => {
    for (const row of rows ?? []) {
      // Usernames are globally unique (account_settings primary key), so lookup
      // can run beside school resolution; enforce the tenant match before use.
      if (tenantSchoolId && row.tenant_school_id !== tenantSchoolId) continue;
      const email = clean(row.email).toLowerCase();
      if (email && email.includes("@")) {
        emails.add(email);
        accountCandidates.push({ ...row, email });
      }
    }
  };
  const accountProfileColumns = "email,username,national_code,display_name,role,auth_user_id,tenant_school_id";

  try {
    // Portal login uses one restricted RPC to resolve the active school and
    // its role-scoped account candidates in a single database round trip.
    let byUsername: any;
    if (requestedRole) {
      const { data: lookupContext, error: lookupError } = await admin.rpc(
        "resolve_school_portal_login",
        {
          p_school_code: schoolCode,
          p_username_variants: variants,
          p_role_aliases: requestedRoleAliases,
          p_auth_user_id: null,
          p_school_id: null,
          p_requested_role: requestedRole,
          p_require_active_subscription: requireActiveSubscription,
          p_national_code: null,
        },
      );
      if (lookupError) throw lookupError;
      const schoolCount = Number(lookupContext?.school_count ?? 0);
      if (schoolCount > 1) {
        console.error("school-code lookup ambiguous", JSON.stringify({ role: requestedRole }));
        return respond({ message: "کد مدرسه در سامانه نیازمند بررسی مدیر است؛ با پشتیبانی تماس بگیرید." }, 409);
      }
      if (schoolCount !== 1 || !lookupContext?.school?.id) {
        console.warn("login-by-username rejected", JSON.stringify({ stage: "school_not_found", role: requestedRole }));
        return respond({ message: "نام کاربری یا رمز عبور صحیح نیست؛ کد مدرسه را بررسی کنید." }, 401);
      }
      selectedSchool = lookupContext.school;
      selectedSchoolId = lookupContext.school.id;
      byUsername = { data: Array.isArray(lookupContext.accounts) ? lookupContext.accounts : [], error: null };
    } else {
      let byUsernameQuery = admin.from("account_settings").select(accountProfileColumns).in("username", variants);
      byUsername = await byUsernameQuery.limit(10);
    }
    if (byUsername.error) throw byUsername.error;
    addAccounts(byUsername.data);

    // If the username is a mobile number, support teachers whose account username
    // is still their national code and whose phone is stored in the teachers table.
    if (!emails.size && /^\d{10,14}$/.test(normalizeDigits(username).replace(/\D/g, ""))) {
      // Newer teacher accounts may have a registered phone but no national code
      // on account_settings. Match that phone directly, within the selected school.
      if (requestedRole === "teacher" && selectedSchoolId) {
        const enteredPhone = normalizePhone(username);
        const accountSettingsByPhone = await admin.from("account_settings")
          .select("email,phone,username,national_code,display_name,role,auth_user_id,tenant_school_id").eq("tenant_school_id", selectedSchoolId)
          .in("role", requestedRoleAliases).limit(500);
        if (accountSettingsByPhone.error) throw accountSettingsByPhone.error;
        addAccounts((accountSettingsByPhone.data ?? []).filter((row: { phone?: string | null }) =>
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
        let byCodeQuery = admin.from("account_settings").select(accountProfileColumns).in("national_code", codes);
        if (selectedSchoolId) byCodeQuery = byCodeQuery.eq("tenant_school_id", selectedSchoolId);
        if (requestedRoleAliases.length) byCodeQuery = byCodeQuery.in("role", requestedRoleAliases);
        const byCode = await byCodeQuery.limit(10);
        if (byCode.error) throw byCode.error;
        addAccounts(byCode.data);
      }
      }
      if (!emails.size) {
        let byCodeQuery = admin.from("account_settings").select(accountProfileColumns).in("national_code", variants);
        if (selectedSchoolId) byCodeQuery = byCodeQuery.eq("tenant_school_id", selectedSchoolId);
        if (requestedRoleAliases.length) byCodeQuery = byCodeQuery.in("role", requestedRoleAliases);
        const byCode = await byCodeQuery.limit(10);
        if (byCode.error) throw byCode.error;
        addAccounts(byCode.data);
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
  logPerf("school_and_account_resolution");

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
  logPerf("password_auth");
  if (error || !data.session || !data.user) {
    const authErrorStatus = Number((error as { status?: number } | null)?.status ?? 0);
    const authErrorCode = clean((error as { code?: string } | null)?.code ?? "");
    console.warn("login-by-username rejected", JSON.stringify({
      stage: "password_auth_failed",
      role: requestedRole || null,
      auth_error_code: authErrorCode || null,
      auth_status: authErrorStatus || null,
    }));
    if (authErrorStatus === 429 || /rate|too_many|over_request/i.test(authErrorCode)) {
      return respond({ message: "تعداد درخواست‌های ورود بیش از حد مجاز است؛ کمی بعد دوباره تلاش کنید." }, 429);
    }
    return respond({ message: "نام کاربری یا رمز عبور صحیح نیست؛ اطلاعات ورود را بررسی کنید یا از بازیابی رمز عبور استفاده کنید." }, 401);
  }

  // Reuse the school-scoped account row resolved before Auth; avoid a second
  // account_settings round trip after password verification.
  let portalProfile: Record<string, any> | null = null;
  let memberships: Array<{ role?: string | null; school_id?: string | null }> = [];
  let subscriptionActive: boolean | null = null;
  let portalClassName = "";
  if (requestedRole) {
    const expected = requestedRoleAliases;
    if (!expected.length || !selectedSchoolId) return respond({ message: "نقش ورود معتبر نیست." }, 400);
    portalProfile = accountCandidates.find((account) =>
      clean(account.email).toLowerCase() === email &&
      clean(account.auth_user_id) === data.user.id &&
      expected.includes(clean(account.role)) &&
      account.tenant_school_id === selectedSchoolId
    ) ?? null;
    if (!portalProfile) return respond({ message: "این حساب اجازه ورود به پنل انتخاب‌شده را ندارد." }, 403);
    const verifiedProfile = portalProfile;

    // Verify account ownership, active membership, subscription, and (for
    // students) roster placement in one service-role-only database round trip.
    const { data: accessContext, error: accessError } = await admin.rpc(
      "resolve_school_portal_login",
      {
        p_school_code: null,
        p_username_variants: null,
        p_role_aliases: expected,
        p_auth_user_id: data.user.id,
        p_school_id: selectedSchoolId,
        p_requested_role: requestedRole,
        p_require_active_subscription: requireActiveSubscription,
        p_national_code: clean(verifiedProfile.national_code),
      },
    );
    if (accessError) {
      console.error("login-by-username school access RPC failed", JSON.stringify({ code: accessError.code ?? null }));
      return respond({ message: "بررسی دسترسی مدرسه انجام نشد؛ دوباره تلاش کنید." }, 503);
    }
    if (accessContext?.account_authorized !== true) {
      return respond({ message: "این حساب اجازه ورود به پنل انتخاب‌شده را ندارد." }, 403);
    }

    memberships = Array.isArray(accessContext.memberships) ? accessContext.memberships : [];
    if (!memberships.some((membership) =>
      expected.includes(clean(membership.role)) && membership.school_id === selectedSchoolId)) {
      return respond({ message: "عضویت فعال برای این پنل ثبت نشده است." }, 403);
    }

    if (requestedRole === "student") {
      const studentMatchCount = Number(accessContext.student_match_count ?? 0);
      const studentClassName = clean(accessContext.student_class_name);
      if (studentMatchCount !== 1 || !studentClassName) {
        return respond({ message: "پرونده یا کلاس ثبت‌شده برای این دانش‌آموز در مدرسه انتخاب‌شده پیدا نشد؛ اطلاعات پرونده را با مدرسه بررسی کنید." }, 403);
      }
      portalClassName = studentClassName;
    }

    if (requireActiveSubscription) {
      subscriptionActive = accessContext.subscription_active === true;
      if (!subscriptionActive) {
        return respond({ message: "اشتراک این مدرسه فعال نیست؛ برای تمدید با پشتیبانی فراهوش تماس بگیرید." }, 403);
      }
    }
  }

  logPerf("school_access_checks");
  const membershipRoles = new Set(memberships.map((item) => clean(item.role).toLowerCase()));
  const availableRoles: string[] = [];
  if (["executive","educational","cultural","deputy","executive_deputy","educational_deputy","pastoral_deputy"]
      .includes(clean(portalProfile?.role).toLowerCase()) ||
      [...membershipRoles].some((role) => ["executive","educational","cultural","deputy","executive_deputy","educational_deputy","pastoral_deputy"].includes(role))) {
    availableRoles.push("deputy");
  }
  if (clean(portalProfile?.role).toLowerCase() === "teacher" || membershipRoles.has("teacher")) availableRoles.push("teacher");

  // A valid school-issued username/password is sufficient for every role.
  // Role, school, active membership and (for the portal) subscription checks remain mandatory.
  // No first-login password rotation is required.
  if (requestedRole && !deferLegacyPasswordMarkerCleanup) {
    const markerCleanup = await clearLegacyPasswordMarker(admin, data.user, requestedRole);
    if (markerCleanup.error) {
      console.error("legacy password marker cleanup failed", JSON.stringify({
        role: requestedRole, code: markerCleanup.error.code ?? null,
      }));
      return respond({ message: "ورود تأیید شد، اما فعال‌سازی حساب کامل نشد؛ دوباره تلاش کنید." }, 503);
    }
  }
  const classroomGroupId = requestedRole === "student"
    ? resolveTrustedClassroomGroup(portalClassName).groupId
    : null;
  logPerf("login_total_before_response");
  return respond({
    session: data.session,
    user: requestedRole ? { id: data.user.id } : data.user,
    ...(requestedRole ? {
      profile: {
        username: clean(portalProfile?.username),
        display_name: clean(portalProfile?.display_name) || clean(portalProfile?.username),
        role: clean(portalProfile?.role),
        class_name: portalClassName,
        school_id: selectedSchoolId,
        school_name: String(selectedSchool?.name ?? "").replace(/[\u200f\u202a-\u202e]/g, "").trim(),
        classroom_group_id: classroomGroupId,
        available_roles: availableRoles,
      },
      school: selectedSchool,
      memberships,
      subscription_active: subscriptionActive,
      available_roles: availableRoles,
    } : {}),
  });
});
