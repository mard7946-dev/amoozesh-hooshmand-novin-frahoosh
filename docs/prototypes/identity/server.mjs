import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { createPkceTransaction, safeEqualText, validateIdToken } from "./src/oidc-client.mjs";

const HOST = process.env.POC_CLIENT_HOST ?? "127.0.0.1";
const PORT = Number(process.env.POC_CLIENT_PORT ?? 8090);
const ISSUER = process.env.OIDC_ISSUER ?? "http://idp.localtest.me:8080/realms/frahoosh-poc";
const CLIENT_ID = process.env.OIDC_CLIENT_ID ?? "frahoosh-poc-web";
const REDIRECT_URI = process.env.OIDC_REDIRECT_URI ?? "http://127.0.0.1:8090/callback";
const SESSION_COOKIE = "frahoosh_poc_session";
const SESSION_TTL_MS = 10 * 60 * 1000;
const TRANSACTION_TTL_MS = 5 * 60 * 1000;
const sessions = new Map();
let discoveryCache = null;

const randomId = () => randomBytes(32).toString("base64url");
const requestUrl = request => new URL(request.url ?? "/", "http://127.0.0.1");
const escapeHtml = value => String(value ?? "").replace(/[&<>"']/g, character => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
}[character]));

function headers(extra = {}) {
  return {
    "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store, private",
    "Pragma": "no-cache", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...extra,
  };
}
function htmlPage(title, body, status = 200, extraHeaders = {}) {
  const markup = "<!doctype html><html lang='fa' dir='rtl'><head><meta charset='utf-8'>" +
    "<meta name='viewport' content='width=device-width,initial-scale=1'><title>" + escapeHtml(title) + "</title>" +
    "<style>body{font-family:system-ui,sans-serif;max-width:680px;margin:8vh auto;padding:24px;line-height:1.9;color:#172033;background:#f8fafc}" +
    "main{background:white;border:1px solid #e2e8f0;border-radius:18px;padding:28px}a{display:inline-block;background:#166534;color:white;text-decoration:none;padding:10px 18px;border-radius:10px}" +
    "small{color:#64748b;overflow-wrap:anywhere}.notice{background:#fef3c7;padding:12px;border-radius:10px}</style></head><body><main><h1>" +
    escapeHtml(title) + "</h1>" + body + "</main></body></html>";
  return { status, headers: headers(extraHeaders), body: markup };
}
function parseCookies(header = "") {
  const cookies = {};
  for (const item of header.split(";")) {
    const index = item.indexOf("=");
    if (index <= 0) continue;
    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    if (/^[A-Za-z0-9_-]+$/.test(key)) cookies[key] = value;
  }
  return cookies;
}
function cookieValue(request) {
  const value = parseCookies(request.headers.cookie)[SESSION_COOKIE];
  return typeof value === "string" && /^[A-Za-z0-9_-]{32,80}$/.test(value) ? value : null;
}
function setSessionCookie(id, maxAge = 600) {
  return SESSION_COOKIE + "=" + id + "; HttpOnly; SameSite=Lax; Path=/; Max-Age=" + maxAge;
}
function getOrCreateSession(request) {
  const existingId = cookieValue(request);
  const existing = existingId ? sessions.get(existingId) : null;
  if (existing && existing.expiresAt > Date.now()) {
    existing.expiresAt = Date.now() + SESSION_TTL_MS;
    return { id: existingId, session: existing, cookie: null };
  }
  const id = randomId();
  const session = { expiresAt: Date.now() + SESSION_TTL_MS, pending: new Map(), identity: null };
  sessions.set(id, session);
  return { id, session, cookie: setSessionCookie(id) };
}
async function getDiscovery() {
  if (discoveryCache && discoveryCache.expiresAt > Date.now()) return discoveryCache.document;
  const response = await fetch(ISSUER + "/.well-known/openid-configuration", {
    signal: AbortSignal.timeout(5000), redirect: "manual", headers: { Accept: "application/json" },
  });
  if (!response.ok || response.status >= 300) throw new Error("discovery_unavailable");
  const document = await response.json();
  const issuerUrl = new URL(ISSUER);
  if (document.issuer !== ISSUER) throw new Error("discovery_issuer_mismatch");
  for (const key of ["authorization_endpoint", "token_endpoint", "jwks_uri"]) {
    const endpoint = new URL(document[key]);
    if (endpoint.origin !== issuerUrl.origin || !endpoint.pathname.startsWith(issuerUrl.pathname)) {
      throw new Error("discovery_endpoint_mismatch");
    }
  }
  if (!document.response_types_supported?.includes("code") ||
      !document.code_challenge_methods_supported?.includes("S256")) throw new Error("oidc_pkce_not_supported");
  discoveryCache = { document, expiresAt: Date.now() + 60_000 };
  return document;
}
async function handleLogin(request) {
  const { session, cookie } = getOrCreateSession(request);
  session.identity = null;
  session.pending.clear();
  const transaction = createPkceTransaction();
  session.pending.set(transaction.state, {
    nonce: transaction.nonce, verifier: transaction.verifier, expiresAt: Date.now() + TRANSACTION_TTL_MS,
  });
  const discovery = await getDiscovery();
  const authorization = new URL(discovery.authorization_endpoint);
  authorization.searchParams.set("client_id", CLIENT_ID);
  authorization.searchParams.set("response_type", "code");
  authorization.searchParams.set("redirect_uri", REDIRECT_URI);
  authorization.searchParams.set("scope", "openid profile");
  authorization.searchParams.set("state", transaction.state);
  authorization.searchParams.set("nonce", transaction.nonce);
  authorization.searchParams.set("code_challenge", transaction.challenge);
  authorization.searchParams.set("code_challenge_method", "S256");
  const extra = { Location: authorization.href };
  if (cookie) extra["Set-Cookie"] = cookie;
  return { status: 302, headers: headers(extra), body: "" };
}
async function handleCallback(request) {
  const id = cookieValue(request);
  const session = id ? sessions.get(id) : null;
  const url = requestUrl(request);
  const state = url.searchParams.get("state") ?? "";
  const code = url.searchParams.get("code") ?? "";
  const expectedState = session?.pending ? [...session.pending.keys()][0] ?? "" : "";
  const transaction = session?.pending?.get(state);
  if (!session || session.expiresAt <= Date.now() || !transaction ||
      transaction.expiresAt <= Date.now() || !safeEqualText(state, expectedState)) {
    return htmlPage("ورود تأیید نشد", "<p>درخواست ورود معتبر یا قابل استفادهٔ مجدد نیست. دوباره آغاز کنید.</p><a href='/login'>شروع دوباره</a>", 400);
  }
  session.pending.delete(state);
  if (url.searchParams.has("error") || !code || code.length > 4096) {
    return htmlPage("ورود انجام نشد", "<p>ارائه‌دهنده درخواست ورود را کامل نکرد. دوباره تلاش کنید.</p><a href='/login'>تلاش دوباره</a>", 401);
  }
  const discovery = await getDiscovery();
  const body = new URLSearchParams({
    grant_type: "authorization_code", client_id: CLIENT_ID, code,
    redirect_uri: REDIRECT_URI, code_verifier: transaction.verifier,
  });
  const tokenResponse = await fetch(discovery.token_endpoint, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body, signal: AbortSignal.timeout(7000), redirect: "manual",
  });
  if (!tokenResponse.ok || tokenResponse.status >= 300) {
    return htmlPage("ورود تأیید نشد", "<p>تبادل کد ورود ناموفق بود. دوباره شروع کنید.</p><a href='/login'>شروع دوباره</a>", 401);
  }
  const tokenSet = await tokenResponse.json();
  if (typeof tokenSet.id_token !== "string" || tokenSet.token_type?.toLowerCase() !== "bearer") {
    return htmlPage("پاسخ ورود معتبر نیست", "<p>ارائه‌دهنده پاسخ مورد انتظار را برنگرداند.</p><a href='/login'>شروع دوباره</a>", 502);
  }
  const jwksResponse = await fetch(discovery.jwks_uri, {
    headers: { Accept: "application/json" }, signal: AbortSignal.timeout(5000), redirect: "manual",
  });
  if (!jwksResponse.ok || jwksResponse.status >= 300) throw new Error("jwks_unavailable");
  const identity = validateIdToken(tokenSet.id_token, {
    issuer: ISSUER, audience: CLIENT_ID, nonce: transaction.nonce, jwks: await jwksResponse.json(),
  });
  const rotatedId = randomId();
  sessions.delete(id);
  sessions.set(rotatedId, { expiresAt: Date.now() + SESSION_TTL_MS, pending: new Map(), identity });
  return { status: 303, headers: headers({ Location: "/", "Set-Cookie": setSessionCookie(rotatedId) }), body: "" };
}
async function route(request) {
  const url = requestUrl(request);
  if (request.method === "GET" && url.pathname === "/health") {
    return { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
      body: JSON.stringify({ status: "ok", mode: "local-oidc-poc" }) };
  }
  if (request.method === "GET" && url.pathname === "/") {
    const id = cookieValue(request);
    const session = id ? sessions.get(id) : null;
    if (session?.identity && session.expiresAt > Date.now()) {
      const identity = session.identity;
      return htmlPage("ورود آزمایشی موفق",
        "<p>جریان OIDC با موفقیت کامل شد و امضای توکن شناسه تأیید شد.</p>" +
        "<p><strong>نام کاربر ساختگی:</strong> " + escapeHtml(identity.username || "ثبت نشده") + "</p>" +
        "<p><strong>شناسهٔ پایدار sub:</strong><br><small>" + escapeHtml(identity.sub) + "</small></p>" +
        "<p><strong>صادرکننده:</strong><br><small>" + escapeHtml(identity.issuer) + "</small></p>" +
        "<p><strong>مخاطب توکن:</strong> " + escapeHtml(identity.audience) + "</p>" +
        "<p class='notice'>هیچ access token یا id token به مرورگر نمایش داده یا در کوکی ذخیره نشده است.</p>" +
        "<a href='/logout'>خروج از نشست آزمایشی</a>");
    }
    return htmlPage("آزمایش ورود فراهوش",
      "<p>این صفحه فقط برای آزمون محلی با حساب ساختگی است.</p>" +
      "<p>ورود با OIDC Authorization Code + PKCE انجام می‌شود.</p>" +
      "<a href='/login'>ورود آزمایشی با Keycloak</a>" +
      "<p class='notice'>از اطلاعات واقعی مدرسه یا رمزهای حساب‌های واقعی استفاده نکنید.</p>");
  }
  if (request.method === "GET" && url.pathname === "/login") return handleLogin(request);
  if (request.method === "GET" && url.pathname === "/callback") return handleCallback(request);
  if (request.method === "GET" && url.pathname === "/logout") {
    const id = cookieValue(request);
    if (id) sessions.delete(id);
    return { status: 303, headers: headers({ Location: "/", "Set-Cookie": setSessionCookie("", 0) }), body: "" };
  }
  return htmlPage("یافت نشد", "<p>مسیر درخواست وجود ندارد.</p><a href='/'>بازگشت</a>", 404);
}
const server = createServer(async (request, response) => {
  try {
    const result = await route(request);
    response.writeHead(result.status, result.headers);
    response.end(result.body);
  } catch {
    response.writeHead(503, headers());
    response.end("<!doctype html><html lang='fa' dir='rtl'><meta charset='utf-8'><p>سرویس ورود آزمایشی موقتاً در دسترس نیست.</p><a href='/'>بازگشت</a></html>");
  }
});
server.listen(PORT, HOST, () => process.stdout.write("Local OIDC PoC listening on http://" + HOST + ":" + PORT + "\n"));
