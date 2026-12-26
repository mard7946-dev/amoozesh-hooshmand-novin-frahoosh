import {
  createTeamsGraphTokenProvider,
  TeamsGraphTokenError,
} from "../classroom/teams/graph-token-provider.ts";

Deno.test("requests an app-only Graph token and reuses it until the refresh window", async () => {
  let calls = 0;
  let now = 1_000_000;
  let requestBody = "";
  const provider = createTeamsGraphTokenProvider({
    tenantId: "tenant-id",
    clientId: "client-id",
    clientSecret: "client-secret",
    now: () => now,
    fetchImpl: async (input, init) => {
      calls++;
      if (String(input) !== "https://login.microsoftonline.com/tenant-id/oauth2/v2.0/token") {
        throw new Error("Unexpected identity endpoint");
      }
      requestBody = String(init?.body ?? "");
      return new Response(JSON.stringify({
        token_type: "Bearer",
        expires_in: 3600,
        access_token: "mock-graph-access-token",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });

  const first = await provider.getAccessToken();
  const second = await provider.getAccessToken();
  if (first !== second || calls !== 1) throw new Error("Valid token should be cached");
  const form = new URLSearchParams(requestBody);
  if (form.get("client_id") !== "client-id" ||
      form.get("client_secret") !== "client-secret" ||
      form.get("grant_type") !== "client_credentials" ||
      form.get("scope") !== "https://graph.microsoft.com/.default") {
    throw new Error("Client-credentials request is incomplete");
  }

  now += 56 * 60 * 1000;
  await provider.getAccessToken();
  if (Number(calls) !== 2) throw new Error("Token must refresh before expiry");
});

Deno.test("coalesces concurrent token requests into one identity request", async () => {
  let calls = 0;
  const provider = createTeamsGraphTokenProvider({
    tenantId: "tenant",
    clientId: "client",
    clientSecret: "secret",
    fetchImpl: async () => {
      calls++;
      await Promise.resolve();
      return new Response(JSON.stringify({
        token_type: "Bearer", expires_in: 3600, access_token: "shared-token",
      }), { status: 200 });
    },
  });
  const tokens = await Promise.all([
    provider.getAccessToken(), provider.getAccessToken(), provider.getAccessToken(),
  ]);
  if (calls !== 1 || tokens.some((token) => token !== "shared-token")) {
    throw new Error("Concurrent requests must share one token acquisition");
  }
});

Deno.test("does not leak client secret or provider response text on authentication failure", async () => {
  const secret = "sensitive-client-secret";
  const provider = createTeamsGraphTokenProvider({
    tenantId: "tenant",
    clientId: "client",
    clientSecret: secret,
    fetchImpl: async () => new Response(JSON.stringify({
      error: "invalid_client",
      error_description: `rejected credential ${secret}`,
    }), { status: 401 }),
  });
  try {
    await provider.getAccessToken();
    throw new Error("Expected token request to fail");
  } catch (error) {
    if (!(error instanceof TeamsGraphTokenError) ||
        error.status !== 401 || error.code !== "invalid_client" ||
        error.message.includes(secret)) {
      throw new Error("Authentication error must be safe and structured");
    }
  }
});

Deno.test("rejects malformed or short-lived token responses", async () => {
  for (const payload of [
    { token_type: "MAC", expires_in: 3600, access_token: "x" },
    { token_type: "Bearer", expires_in: 30, access_token: "x" },
    { token_type: "Bearer", expires_in: 3600 },
  ]) {
    const provider = createTeamsGraphTokenProvider({
      tenantId: "tenant",
      clientId: "client",
      clientSecret: "secret",
      fetchImpl: async () => new Response(JSON.stringify(payload), { status: 200 }),
    });
    let rejected = false;
    try { await provider.getAccessToken(); } catch { rejected = true; }
    if (!rejected) throw new Error("Malformed token response must be rejected");
  }
});
