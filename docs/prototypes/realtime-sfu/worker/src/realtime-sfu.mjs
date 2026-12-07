const DEFAULT_TIMEOUT_MS = 10_000;

export class SfuRequestError extends Error {
  constructor(code, message, status = 502, retryable = undefined) {
    super(message);
    this.name = "SfuRequestError";
    this.code = /^[a-z0-9][a-z0-9_]{0,79}$/.test(String(code)) ? code : "sfu_error";
    this.status = Number.isInteger(status) && status >= 400 && status <= 599 ? status : 502;
    this.retryable = retryable ?? (this.status === 429 || this.status >= 500);
  }
}

export class RealtimeSfuClient {
  constructor(env, fetcher = (...args) => globalThis.fetch(...args), timeoutMs = DEFAULT_TIMEOUT_MS) {
    this.env = env ?? {};
    this.fetcher = fetcher;
    this.timeoutMs = Math.max(1, Math.min(30_000, Math.trunc(timeoutMs) || DEFAULT_TIMEOUT_MS));
  }

  async createSession() {
    const response = await this.#request("/sessions/new", "POST");
    if (typeof response.sessionId !== "string" || !response.sessionId.trim()) {
      throw new SfuRequestError("sfu_session_invalid", "Realtime SFU did not return a session identifier.");
    }
    return response.sessionId;
  }

  addTracks(sessionId, body) {
    return this.#request("/sessions/" + encodeURIComponent(this.#requiredId(sessionId)) + "/tracks/new", "POST", body);
  }

  closeTracks(sessionId, mids) {
    if (!Array.isArray(mids) || mids.some(mid => typeof mid !== "string" || !mid.trim())) {
      throw new TypeError("Track mids must be non-empty strings.");
    }
    if (mids.length === 0) return Promise.resolve({ tracks: [] });
    return this.#request("/sessions/" + encodeURIComponent(this.#requiredId(sessionId)) + "/tracks/close", "PUT", {
      force: true,
      tracks: mids.map(mid => ({ mid })),
    });
  }

  async renegotiate(sessionId, sessionDescription) {
    const result = await this.#request("/sessions/" + encodeURIComponent(this.#requiredId(sessionId)) + "/renegotiate", "PUT", { sessionDescription });
    if (result.errorCode || result.errorDescription) {
      throw new SfuRequestError("sfu_renegotiation_failed", "Realtime SFU could not complete media renegotiation.");
    }
  }

  #requiredId(value) {
    if (typeof value !== "string" || !value.trim() || value.length > 512) throw new TypeError("A valid SFU session ID is required.");
    return value;
  }

  async #request(path, method, body) {
    const appId = String(this.env.REALTIME_SFU_APP_ID ?? "").trim();
    const bearer = String(this.env.REALTIME_SFU_BEARER_TOKEN ?? "").trim();
    if (!appId) throw new Error("REALTIME_SFU_APP_ID is not configured on the server.");
    if (!bearer) throw new Error("REALTIME_SFU_BEARER_TOKEN is not configured on the server.");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    let response;
    try {
      response = await this.fetcher("https://rtc.live.cloudflare.com/v1/apps/" + encodeURIComponent(appId) + path, {
        method,
        headers: { Authorization: "Bearer " + bearer, "Content-Type": "application/json" },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: controller.signal,
      });
    } catch {
      const timedOut = controller.signal.aborted;
      throw new SfuRequestError(timedOut ? "sfu_timeout" : "sfu_network_error", timedOut ? "Realtime SFU request timed out." : "Realtime SFU could not be reached.", 502, true);
    } finally {
      clearTimeout(timer);
    }
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new SfuRequestError("sfu_http_error", "Realtime SFU request failed (" + response.status + ").", response.status);
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new SfuRequestError("sfu_response_invalid", "Realtime SFU returned an invalid response.");
    }
    if (payload.errorCode || payload.errorDescription) {
      throw new SfuRequestError("sfu_operation_failed", "Realtime SFU could not complete the requested media operation.");
    }
    return payload;
  }
}
