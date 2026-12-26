import { createTeamsMeetingService } from "../classroom/teams/meeting-service.ts";

const meeting = {
  externalId: "frahoosh:FRAH001:date:2026-12-12:class:7-1:event:1001",
  subject: "کلاس ۷/۱",
  startDateTime: "2026-12-12T10:00:00.000Z",
  endDateTime: "2026-12-12T10:45:00.000Z",
};

Deno.test("composes Entra client credentials with organizer-scoped Graph meeting creation", async () => {
  const calls: string[] = [];
  const service = createTeamsMeetingService({
    tenantId: "tenant-id",
    clientId: "client-id",
    clientSecret: "client-secret",
    fetchImpl: async (input, init) => {
      const url = String(input);
      calls.push(url);
      if (url.includes("login.microsoftonline.com")) {
        const form = new URLSearchParams(String(init?.body));
        if (form.get("client_id") !== "client-id" ||
            form.get("client_secret") !== "client-secret" ||
            form.get("scope") !== "https://graph.microsoft.com/.default") {
          throw new Error("Incorrect client-credentials request");
        }
        return new Response(JSON.stringify({
          access_token: "server-token",
          token_type: "Bearer",
          expires_in: 3600,
        }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      if (url !== "https://graph.microsoft.com/v1.0/users/entra-organizer-id/onlineMeetings/createOrGet") {
        throw new Error("Unexpected Graph endpoint");
      }
      const headers = new Headers(init?.headers);
      if (headers.get("Authorization") !== "Bearer server-token") {
        throw new Error("Graph call did not use the acquired token");
      }
      const body = JSON.parse(String(init?.body));
      if (body.externalId !== meeting.externalId) throw new Error("Meeting identity changed");
      return new Response(JSON.stringify({
        id: "graph-meeting-id",
        joinWebUrl: "https://teams.microsoft.com/l/meetup-join/example",
        subject: meeting.subject,
      }), { status: 201, headers: { "Content-Type": "application/json" } });
    },
  });
  const result = await service.createOrGetMeeting({
    organizerEntraObjectId: "entra-organizer-id",
    meeting,
  });
  if (result.meeting.id !== "graph-meeting-id" || !result.created) {
    throw new Error("Meeting service did not return the created meeting");
  }
  if (calls.length !== 2) throw new Error("Expected one token request and one Graph request");
});

Deno.test("does not call Graph when Entra token acquisition fails", async () => {
  let graphCalled = false;
  const service = createTeamsMeetingService({
    tenantId: "tenant-id",
    clientId: "client-id",
    clientSecret: "client-secret",
    fetchImpl: async (input) => {
      if (String(input).includes("graph.microsoft.com")) graphCalled = true;
      return new Response(JSON.stringify({ error: "invalid_client" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    },
  });
  let rejected = false;
  try {
    await service.createOrGetMeeting({ meeting });
  } catch {
    rejected = true;
  }
  if (!rejected || graphCalled) throw new Error("Graph must not be called without a valid token");
});
