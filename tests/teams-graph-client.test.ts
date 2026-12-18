import {
  createTeamsGraphClient,
  TeamsGraphRequestError,
} from "../classroom/teams/graph-client.ts";

const validMeeting = {
  externalId: "frahoosh:FRAH001:class-7-1:2026-12-12:period-1",
  subject: "کلاس ۷/۱",
  startDateTime: "2026-12-12T10:00:00.000Z",
  endDateTime: "2026-12-12T10:45:00.000Z",
};

Deno.test("creates a meeting through the delegated /me endpoint", async () => {
  let requestUrl = "";
  let requestInit: RequestInit | undefined;
  const client = createTeamsGraphClient({
    accessToken: "test-access-token",
    fetchImpl: async (input, init) => {
      requestUrl = String(input);
      requestInit = init;
      return new Response(JSON.stringify({
        id: "meeting-123",
        joinWebUrl: "https://teams.microsoft.com/l/meetup-join/test",
        subject: validMeeting.subject,
      }), { status: 201, headers: { "Content-Type": "application/json" } });
    },
  });

  const result = await client.createOrGetMeeting({ meeting: validMeeting });

  if (requestUrl !== "https://graph.microsoft.com/v1.0/me/onlineMeetings/createOrGet") {
    throw new Error("Delegated requests must use the /me endpoint");
  }
  if (requestInit?.method !== "POST") throw new Error("Expected POST");
  const headers = new Headers(requestInit?.headers);
  if (headers.get("Authorization") !== "Bearer test-access-token") {
    throw new Error("Expected bearer token header");
  }
  const body = JSON.parse(String(requestInit?.body));
  if (body.externalId !== validMeeting.externalId) throw new Error("External ID must be preserved");
  if (result.created !== true || result.meeting.id !== "meeting-123") {
    throw new Error("201 must be reported as a newly created meeting");
  }
});

Deno.test("uses the organizer-specific endpoint and encodes the Entra object ID", async () => {
  let requestUrl = "";
  const client = createTeamsGraphClient({
    accessToken: "test-token",
    fetchImpl: async (input) => {
      requestUrl = String(input);
      return new Response(JSON.stringify({
        id: "existing-meeting",
        joinWebUrl: "https://teams.microsoft.com/join/existing",
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    },
  });

  const result = await client.createOrGetMeeting({
    organizerEntraObjectId: "organizer/id",
    meeting: validMeeting,
  });

  if (!requestUrl.includes("/users/organizer%2Fid/onlineMeetings/createOrGet")) {
    throw new Error("Organizer ID must be URL encoded in the user-scoped endpoint");
  }
  if (result.created !== false || result.meeting.id !== "existing-meeting") {
    throw new Error("200 must be reported as an existing meeting");
  }
});

Deno.test("rejects invalid time windows before making a network request", async () => {
  let called = false;
  const client = createTeamsGraphClient({
    accessToken: "test-token",
    fetchImpl: async () => {
      called = true;
      return new Response("{}");
    },
  });

  let rejected = false;
  try {
    await client.createOrGetMeeting({
      meeting: { ...validMeeting, endDateTime: validMeeting.startDateTime },
    });
  } catch (error) {
    rejected = error instanceof RangeError;
  }
  if (!rejected || called) throw new Error("Invalid time window must fail before network access");
});

Deno.test("surfaces Graph error metadata without exposing the bearer token", async () => {
  const secret = "never-include-this-token-in-errors";
  const client = createTeamsGraphClient({
    accessToken: secret,
    fetchImpl: async () => new Response(JSON.stringify({
      error: { code: "Forbidden", message: "Application access policy denied this organizer" },
      requestId: "request-456",
    }), {
      status: 403,
      headers: { "Content-Type": "application/json", "Retry-After": "30" },
    }),
  });

  try {
    await client.createOrGetMeeting({ meeting: validMeeting });
    throw new Error("Expected Graph request to fail");
  } catch (error) {
    if (!(error instanceof TeamsGraphRequestError)) throw error;
    if (error.status !== 403 || error.code !== "Forbidden" ||
        error.requestId !== "request-456" || error.retryAfter !== "30") {
      throw new Error("Graph error metadata was not preserved");
    }
    if (error.message.includes(secret)) throw new Error("Bearer token leaked into error message");
  }
});

Deno.test("rejects a malformed successful Graph response", async () => {
  const client = createTeamsGraphClient({
    accessToken: "test-token",
    fetchImpl: async () => new Response(JSON.stringify({ id: "missing-join-url" }), {
      status: 201,
      headers: { "Content-Type": "application/json" },
    }),
  });

  let rejected = false;
  try {
    await client.createOrGetMeeting({ meeting: validMeeting });
  } catch (error) {
    rejected = error instanceof Error && error.message.includes("joinWebUrl");
  }
  if (!rejected) throw new Error("Malformed success response must be rejected");
});

Deno.test("requires a token and validates required meeting fields", async () => {
  let missingTokenRejected = false;
  try {
    createTeamsGraphClient({ accessToken: "" });
  } catch (error) {
    missingTokenRejected = error instanceof TypeError;
  }
  if (!missingTokenRejected) throw new Error("Missing token must be rejected");

  const client = createTeamsGraphClient({ accessToken: "test-token" });
  let missingIdRejected = false;
  try {
    await client.createOrGetMeeting({
      meeting: { ...validMeeting, externalId: " " },
    });
  } catch (error) {
    missingIdRejected = error instanceof TypeError;
  }
  if (!missingIdRejected) throw new Error("Blank external ID must be rejected");
});
