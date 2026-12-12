/**
 * Server-side Microsoft Graph v1.0 client seam for Teams meeting provisioning.
 *
 * This module deliberately does not acquire tokens, persist meetings, or call
 * Supabase. Supply a short-lived access token from an approved server-side
 * identity flow. Never bundle this module's token into browser code.
 *
 * API: https://learn.microsoft.com/en-us/graph/api/onlinemeeting-createorget
 */

export interface TeamsMeetingInput {
  externalId: string;
  subject: string;
  startDateTime: string;
  endDateTime: string;
  participants?: Record<string, unknown>;
}

export interface TeamsOnlineMeeting {
  id: string;
  joinWebUrl: string;
  subject?: string;
  startDateTime?: string;
  endDateTime?: string;
}

export interface TeamsGraphClientOptions {
  accessToken: string;
  fetchImpl?: typeof fetch;
}

export interface CreateOrGetMeetingOptions {
  /** Omit only when using a delegated token for POST /me. */
  organizerEntraObjectId?: string;
  meeting: TeamsMeetingInput;
}

export class TeamsGraphRequestError extends Error {
  readonly status: number;
  readonly code: string | null;
  readonly requestId: string | null;
  readonly retryAfter: string | null;

  constructor(input: {
    status: number;
    message: string;
    code?: string | null;
    requestId?: string | null;
    retryAfter?: string | null;
  }) {
    super(input.message);
    this.name = "TeamsGraphRequestError";
    this.status = input.status;
    this.code = input.code ?? null;
    this.requestId = input.requestId ?? null;
    this.retryAfter = input.retryAfter ?? null;
  }
}

function validateMeeting(meeting: TeamsMeetingInput): void {
  if (!meeting || typeof meeting !== "object") {
    throw new TypeError("meeting is required");
  }
  for (const [field, value] of [
    ["externalId", meeting.externalId],
    ["subject", meeting.subject],
    ["startDateTime", meeting.startDateTime],
    ["endDateTime", meeting.endDateTime],
  ] as const) {
    if (typeof value !== "string" || !value.trim()) {
      throw new TypeError(`meeting.${field} must be a non-empty string`);
    }
  }

  const start = Date.parse(meeting.startDateTime);
  const end = Date.parse(meeting.endDateTime);
  if (!Number.isFinite(start) || !Number.isFinite(end)) {
    throw new TypeError("meeting dates must be valid ISO-compatible date-time values");
  }
  if (end <= start) {
    throw new RangeError("meeting.endDateTime must be later than meeting.startDateTime");
  }
  if (meeting.participants !== undefined &&
      (!meeting.participants || typeof meeting.participants !== "object" || Array.isArray(meeting.participants))) {
    throw new TypeError("meeting.participants must be an object when provided");
  }
}

async function readGraphError(response: Response): Promise<{
  message: string;
  code: string | null;
  requestId: string | null;
}> {
  let payload: Record<string, unknown> = {};
  try {
    const parsed: unknown = await response.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      payload = parsed as Record<string, unknown>;
    }
  } catch {
    // Graph and intermediary failures do not always return JSON.
  }
  const graphError = payload.error && typeof payload.error === "object"
    ? payload.error as Record<string, unknown>
    : {};
  const headersRequestId = response.headers.get("request-id") ??
    response.headers.get("client-request-id");
  return {
    message: typeof graphError.message === "string"
      ? graphError.message
      : `Microsoft Graph request failed with HTTP ${response.status}`,
    code: typeof graphError.code === "string" ? graphError.code : null,
    requestId: typeof payload.requestId === "string" ? payload.requestId : headersRequestId,
  };
}

function parseMeeting(payload: unknown): TeamsOnlineMeeting {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Microsoft Graph returned an invalid onlineMeeting payload");
  }
  const value = payload as Record<string, unknown>;
  if (typeof value.id !== "string" || !value.id ||
      typeof value.joinWebUrl !== "string" || !value.joinWebUrl) {
    throw new Error("Microsoft Graph response is missing meeting id or joinWebUrl");
  }
  return {
    id: value.id,
    joinWebUrl: value.joinWebUrl,
    ...(typeof value.subject === "string" ? { subject: value.subject } : {}),
    ...(typeof value.startDateTime === "string" ? { startDateTime: value.startDateTime } : {}),
    ...(typeof value.endDateTime === "string" ? { endDateTime: value.endDateTime } : {}),
  };
}

export function createTeamsGraphClient(options: TeamsGraphClientOptions) {
  const token = options.accessToken?.trim();
  if (!token) throw new TypeError("A Microsoft Graph access token is required");
  const fetchImpl = options.fetchImpl ?? fetch;

  return {
    async createOrGetMeeting(
      input: CreateOrGetMeetingOptions,
    ): Promise<{ meeting: TeamsOnlineMeeting; created: boolean }> {
      validateMeeting(input?.meeting);

      const organizerId = input.organizerEntraObjectId?.trim();
      if (input.organizerEntraObjectId !== undefined && !organizerId) {
        throw new TypeError("organizerEntraObjectId must be a non-empty Entra object ID");
      }
      const ownerPath = organizerId
        ? `/users/${encodeURIComponent(organizerId)}`
        : "/me";
      const response = await fetchImpl(
        `https://graph.microsoft.com/v1.0${ownerPath}/onlineMeetings/createOrGet`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(input.meeting),
        },
      );

      if (!response.ok) {
        const error = await readGraphError(response);
        throw new TeamsGraphRequestError({
          status: response.status,
          message: error.message,
          code: error.code,
          requestId: error.requestId,
          retryAfter: response.headers.get("Retry-After"),
        });
      }

      let payload: unknown;
      try {
        payload = await response.json();
      } catch {
        throw new Error("Microsoft Graph returned a non-JSON onlineMeeting response");
      }

      return {
        meeting: parseMeeting(payload),
        created: response.status === 201,
      };
    },
  };
}
