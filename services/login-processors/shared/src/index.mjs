const MAX_BODY_BYTES = 16 * 1024;
const BLOCKED_PRODUCTION_PROJECT_REF = "gtmmllcxhdejwjjnyzrh";
const ALLOWED_ROLES = new Set(["manager", "deputy", "teacher", "parent", "student", "counselor"]);

function allowedOrigins(env) {
  return new Set(String(env.ALLOWED_ORIGINS ?? "").split(",").map(value => value.trim()).filter(Boolean));
}

function responseHeaders(origin, allowed) {
  const headers = new Headers({
    "Cache-Control": "no-store, private",
    "Vary": "Origin",
    "X-Content-Type-Options": "nosniff",
  });
  if (origin && allowed.has(origin)) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "POST, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "content-type");
    headers.set("Access-Control-Max-Age", "600");
  }
  return headers;
}

function json(body, status, origin, allowed, nodeId) {
  const headers = responseHeaders(origin, allowed);
  headers.set("Content-Type", "application/json; charset=utf-8");
  if (nodeId) headers.set("X-Frahoosh-Login-Node", nodeId);
  return new Response(JSON.stringify(body), { status, headers });
}

function resolveTarget(env) {
  try {
    const target = new URL(String(env.SUPABASE_LOGIN_URL ?? ""));
    const suffix = ".supabase.co";
    if (target.protocol !== "https:" || !target.hostname.endsWith(suffix) ||
        target.port || target.pathname !== "/functions/v1/login-by-username" ||
        target.search || target.hash) return null;
    const projectRef = target.hostname.slice(0, -suffix.length);
    const expectedStagingRef = String(env.SUPABASE_STAGING_PROJECT_REF ?? "").trim();
    if (!/^[a-z0-9]{20}$/.test(projectRef) ||
        !/^[a-z0-9]{20}$/.test(expectedStagingRef) ||
        projectRef !== expectedStagingRef ||
        projectRef === BLOCKED_PRODUCTION_PROJECT_REF) return null;
    const anonKey = String(env.SUPABASE_ANON_KEY ?? "").trim();
    if (!anonKey) return null;
    return { href: target.href, anonKey };
  } catch {
    return null;
  }
}

async function readBoundedBody(request) {
  const declaredLength = Number(request.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_BODY_BYTES) throw new RangeError("body_too_large");
  if (!request.body) throw new SyntaxError("body_missing");
  const reader = request.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      throw new RangeError("body_too_large");
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function handleLogin(request, env, origin, allowed, nodeId) {
  const startedAt = performance.now();
  const requestId = crypto.randomUUID();
  const target = resolveTarget(env);
  if (!target) {
    return json({ message: "سرویس ورود آزمایشی پیکربندی نشده است." }, 503, origin, allowed, nodeId);
  }
  if (!origin || !allowed.has(origin)) {
    return json({ message: "مبدأ درخواست مجاز نیست." }, 403, origin, allowed, nodeId);
  }
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return json({ message: "نوع درخواست معتبر نیست." }, 415, origin, allowed, nodeId);
  }

  let bytes;
  let payload;
  try {
    bytes = await readBoundedBody(request);
    payload = JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    const status = error instanceof RangeError ? 413 : 400;
    const message = error instanceof RangeError ? "حجم درخواست بیش از حد مجاز است." : "بدنه درخواست معتبر نیست.";
    return json({ message }, status, origin, allowed, nodeId);
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
      typeof payload.username !== "string" || !payload.username.trim() || payload.username.length > 160 ||
      typeof payload.password !== "string" || !payload.password || payload.password.length > 1024 ||
      typeof payload.school_code !== "string" || !/^[A-Za-z0-9-]{3,40}$/.test(payload.school_code.trim()) ||
      !ALLOWED_ROLES.has(String(payload.role ?? "")) || payload.require_active_subscription !== true ||
      Object.hasOwn(payload, "classroom_group_id") || Object.hasOwn(payload, "group_id")) {
    return json({ message: "اطلاعات ورود معتبر نیست." }, 400, origin, allowed, nodeId);
  }

  try {
    const upstream = await fetch(target.href, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": target.anonKey,
        "Authorization": "Bearer " + target.anonKey,
      },
      body: bytes,
      redirect: "manual",
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      console.warn("login_processor_redirect_blocked", JSON.stringify({ node: nodeId, request_id: requestId }));
      return json({ message: "پاسخ سرویس ورود معتبر نیست." }, 502, origin, allowed, nodeId);
    }
    const headers = responseHeaders(origin, allowed);
    headers.set("Content-Type", upstream.headers.get("content-type") ?? "application/json; charset=utf-8");
    headers.set("X-Frahoosh-Login-Node", nodeId);
    console.info("login_processor_request", JSON.stringify({
      node: nodeId,
      request_id: requestId,
      duration_ms: Math.round(performance.now() - startedAt),
      status: upstream.status,
    }));
    return new Response(upstream.body, { status: upstream.status, headers });
  } catch {
    console.warn("login_processor_upstream_unavailable", JSON.stringify({
      node: nodeId,
      request_id: requestId,
      duration_ms: Math.round(performance.now() - startedAt),
    }));
    return json({ message: "سرویس ورود موقتاً در دسترس نیست." }, 503, origin, allowed, nodeId);
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("origin") ?? "";
    const allowed = allowedOrigins(env);
    const nodeId = String(env.LOGIN_NODE_ID ?? "unconfigured");
    const url = new URL(request.url);

    if (url.pathname === "/health" && request.method === "GET") {
      const configured = Boolean(resolveTarget(env)) && Boolean(nodeId.match(/^node-[123]$/));
      return json({ status: "ok", node: nodeId, configured }, 200, origin, allowed, nodeId);
    }
    if (url.pathname !== "/login") {
      return json({ message: "مسیر درخواست پیدا نشد." }, 404, origin, allowed, nodeId);
    }
    if (request.method === "OPTIONS") {
      if (!origin || !allowed.has(origin)) {
        return json({ message: "مبدأ درخواست مجاز نیست." }, 403, origin, allowed, nodeId);
      }
      return new Response(null, { status: 204, headers: responseHeaders(origin, allowed) });
    }
    if (request.method !== "POST") {
      return json({ message: "روش درخواست مجاز نیست." }, 405, origin, allowed, nodeId);
    }
    return handleLogin(request, env, origin, allowed, nodeId);
  },
};

export { MAX_BODY_BYTES, resolveTarget };
