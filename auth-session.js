/* Frahoosh session refresh: keep authenticated pages alive without exposing tokens. */
(() => {
  const URL_BASE = "https://gtmmllcxhdejwjjnyzrh.supabase.co";
  const API_KEY = "sb_publishable_esNNTGYl6aXb6FlINJxPKA_Dl6KuInP";
  const ACCESS_KEY = "frahoosh_novin_access_token";
  const REFRESH_KEY = "frahoosh_novin_refresh_token";
  const nativeFetch = window.fetch.bind(window);
  let refreshPromise = null;
  async function refreshSession() {
    const refreshToken = sessionStorage.getItem(REFRESH_KEY) || "";
    if (!refreshToken) return false;
    if (refreshPromise) return refreshPromise;
    refreshPromise = (async () => {
      try {
        const response = await nativeFetch(URL_BASE + "/auth/v1/token?grant_type=refresh_token", {
          method: "POST", headers: { "Content-Type": "application/json", "apikey": API_KEY },
          body: JSON.stringify({ refresh_token: refreshToken }), cache: "no-store"
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok || !data.access_token || !data.refresh_token) return false;
        sessionStorage.setItem(ACCESS_KEY, data.access_token);
        sessionStorage.setItem(REFRESH_KEY, data.refresh_token);
        if (data.expires_at) sessionStorage.setItem("frahoosh_novin_token_expires_at", String(data.expires_at));
        // Keep pages that hold long-lived Realtime connections in sync with the rotated token.
        window.dispatchEvent(new CustomEvent("frahoosh:session-refreshed", {
          detail: { access_token: data.access_token }
        }));
        return true;
      } catch (_) { return false; }
      finally { refreshPromise = null; }
    })();
    return refreshPromise;
  }
  window.frahooshRefreshSession = refreshSession;
  const isSupabaseRequest = input => {
    try { return new URL(typeof input === "string" ? input : input.url, location.href).origin === URL_BASE; }
    catch (_) { return false; }
  };
  window.fetch = async (input, init) => {
    let request = new Request(input, init);
    const latestAccess = sessionStorage.getItem(ACCESS_KEY) || "";
    const sentAuthorization = request.headers.get("Authorization") || "";
    const authenticatedRequest = isSupabaseRequest(input) && latestAccess &&
      sentAuthorization.startsWith("Bearer ") && sentAuthorization !== "Bearer " + API_KEY;
    if (authenticatedRequest && sentAuthorization !== "Bearer " + latestAccess) {
      const headers = new Headers(request.headers);
      headers.set("Authorization", "Bearer " + latestAccess);
      request = new Request(request, { headers });
    }
    const retryRequest = request.clone();
    const response = await nativeFetch(request);
    if (response.status !== 401 || !authenticatedRequest || !(await refreshSession())) return response;
    const headers = new Headers(retryRequest.headers);
    headers.set("Authorization", "Bearer " + (sessionStorage.getItem(ACCESS_KEY) || ""));
    return nativeFetch(new Request(retryRequest, { headers }));
  };
  refreshSession();
  window.setInterval(refreshSession, 45 * 60 * 1000);
})();