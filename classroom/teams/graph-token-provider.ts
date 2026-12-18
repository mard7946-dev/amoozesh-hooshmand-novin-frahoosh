/**
 * Microsoft Entra client-credentials token provider for server-side Graph calls.
 *
 * Keep this module in Supabase Edge Functions only. Supply secrets through the
 * platform secret store; never put client credentials in browser bundles,
 * source control, or error messages.
 */
export interface TeamsGraphTokenConfig {
  tenantId: string;
  clientId: string;
  clientSecret: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export class TeamsGraphTokenError extends Error {
  readonly status: number | null;
  readonly code: string | null;
  constructor(message: string, status: number | null = null, code: string | null = null) {
    super(message);
    this.name = "TeamsGraphTokenError";
    this.status = status;
    this.code = code;
  }
}

interface CachedToken {
  accessToken: string;
  expiresAt: number;
}

function required(value: string, field: string): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new TypeError(`${field} is required`);
  }
  return value.trim();
}

function safeCode(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const value = payload as Record<string, unknown>;
  return typeof value.error === "string" ? value.error.slice(0, 80) : null;
}

export function createTeamsGraphTokenProvider(config: TeamsGraphTokenConfig) {
  const tenantId = required(config.tenantId, "tenantId");
  const clientId = required(config.clientId, "clientId");
  const clientSecret = required(config.clientSecret, "clientSecret");
  const fetchImpl = config.fetchImpl ?? fetch;
  const now = config.now ?? Date.now;
  let cached: CachedToken | null = null;
  let inFlight: Promise<string> | null = null;

  async function acquire(): Promise<string> {
    const endpoint = `https://login.microsoftonline.com/${encodeURIComponent(tenantId)}/oauth2/v2.0/token`;
    const body = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      grant_type: "client_credentials",
      scope: "https://graph.microsoft.com/.default",
    });
    let response: Response;
    try {
      response = await fetchImpl(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
        body: body.toString(),
      });
    } catch {
      throw new TeamsGraphTokenError("Microsoft identity endpoint is unavailable");
    }

    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      throw new TeamsGraphTokenError("Microsoft identity endpoint returned invalid JSON", response.status);
    }
    if (!response.ok) {
      throw new TeamsGraphTokenError(
        "Microsoft Graph application authentication was rejected",
        response.status,
        safeCode(payload),
      );
    }
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw new TeamsGraphTokenError("Microsoft identity response is invalid", response.status);
    }
    const value = payload as Record<string, unknown>;
    if (typeof value.access_token !== "string" || !value.access_token.trim() ||
        typeof value.token_type !== "string" || value.token_type.toLowerCase() !== "bearer" ||
        typeof value.expires_in !== "number" || !Number.isFinite(value.expires_in) ||
        value.expires_in <= 60) {
      throw new TeamsGraphTokenError("Microsoft identity response lacks a usable bearer token", response.status);
    }
    cached = {
      accessToken: value.access_token,
      // Refresh five minutes early; do not cache tokens with very short lifetimes.
      expiresAt: now() + value.expires_in * 1000,
    };
    return cached.accessToken;
  }

  return {
    async getAccessToken(): Promise<string> {
      if (cached && cached.expiresAt - now() > 5 * 60 * 1000) return cached.accessToken;
      if (!inFlight) {
        inFlight = acquire().finally(() => { inFlight = null; });
      }
      return await inFlight;
    },
    clearCache(): void {
      cached = null;
    },
  };
}
