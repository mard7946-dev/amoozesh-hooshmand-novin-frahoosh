import { AccessToken } from "npm:livekit-server-sdk@2.19.2";
import { TrackSource } from "npm:@livekit/protocol@1.51.0";

const clean = (value: unknown) => String(value ?? "").trim();

function base64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function encodeJson(value: unknown): string {
  return base64Url(new TextEncoder().encode(JSON.stringify(value)));
}

async function signJwt(claims: Record<string, unknown>): Promise<string> {
  const apiKey = clean(Deno.env.get("LIVEKIT_API_KEY"));
  const apiSecret = clean(Deno.env.get("LIVEKIT_API_SECRET"));
  if (!apiKey || !apiSecret) {
    throw new Error("تنظیمات امن سرویس کلاس آنلاین (LiveKit) هنوز در سرور ثبت نشده است.");
  }

  const now = Math.floor(Date.now() / 1000);
  const header = encodeJson({ alg: "HS256", typ: "JWT" });
  const payload = encodeJson({
    iss: apiKey,
    nbf: now - 5,
    ...claims,
  });
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(apiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = new Uint8Array(await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput),
  ));
  return `${signingInput}.${base64Url(signature)}`;
}

export function getLiveKitWsUrl(): string {
  const value = clean(Deno.env.get("LIVEKIT_URL"));
  if (!/^wss:\/\//i.test(value)) {
    throw new Error("نشانی امن سرور LiveKit باید با wss:// شروع شود.");
  }
  return value.replace(/\/$/, "");
}

function getLiveKitHttpUrl(): string {
  return getLiveKitWsUrl().replace(/^wss:\/\//i, "https://");
}

async function serverToken(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return await signJwt({
    sub: "frahoosh-server",
    exp: now + 120,
    video: { roomCreate: true },
  });
}

async function roomService(method: string, body: Record<string, unknown>): Promise<any> {
  const token = await serverToken();
  const response = await fetch(
    `${getLiveKitHttpUrl()}/twirp/livekit.RoomService/${method}`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    },
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = clean(data?.msg || data?.message || data?.error || data?.code);
    if (response.status === 409 && /already exists|already_exists/i.test(detail)) return data;
    if (response.status === 404 && method === "DeleteRoom") return data;
    console.error("LiveKit RoomService error", method, response.status, detail.slice(0, 240));
    throw new Error("سرویس کلاس آنلاین در ایجاد یا مدیریت اتاق پاسخ معتبر نداد.");
  }
  return data;
}

export async function createLiveKitRoom(roomName: string): Promise<void> {
  if (!/^[a-zA-Z0-9_-]{3,128}$/.test(roomName)) {
    throw new Error("شناسه اتاق کلاس معتبر نیست.");
  }
  await roomService("CreateRoom", {
    name: roomName,
    empty_timeout: 600,
    departure_timeout: 20,
    max_participants: 1000,
  });
}

export async function diagnoseLiveKitServer(): Promise<{ server_host: string; api_auth_valid: true }> {
  // One short-lived room verifies DNS/TLS reachability and that this API key/secret
  // pair is accepted by the LiveKit server. No token or secret is returned.
  const diagnosticRoom = `frahoosh-health-${crypto.randomUUID().replace(/-/g, "")}`;
  await roomService("CreateRoom", {
    name: diagnosticRoom,
    empty_timeout: 60,
    departure_timeout: 20,
    max_participants: 1,
  });
  return {
    server_host: new URL(getLiveKitWsUrl()).host,
    api_auth_valid: true,
  };
}

export async function deleteLiveKitRoom(roomName: string): Promise<void> {
  if (!roomName) return;
  try {
    await roomService("DeleteRoom", { room: roomName });
  } catch (error) {
    if (!String(error).includes("not found") && !String(error).includes("NotFound")) throw error;
  }
}

export function inspectLiveKitParticipantToken(token: string, expectedRoom: string): {
  issuer_present: boolean;
  room_join: boolean;
  room_matches: boolean;
  can_subscribe: boolean;
  expires_in_seconds: number;
} {
  const part = token.split(".")[1] || "";
  const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
  const payload = JSON.parse(atob(normalized.padEnd(Math.ceil(normalized.length / 4) * 4, "=")));
  const video = payload.video && typeof payload.video === "object" ? payload.video : {};
  return {
    issuer_present: Boolean(payload.iss),
    room_join: video.roomJoin === true,
    room_matches: video.room === expectedRoom,
    can_subscribe: video.canSubscribe === true,
    expires_in_seconds: Math.max(0, Number(payload.exp || 0) - Math.floor(Date.now() / 1000)),
  };
}

export async function createLiveKitParticipantToken(
  roomName: string,
  identity: string,
  displayName: string,
  options: { host?: boolean; screenShare?: boolean; ttlSeconds?: number; role?: string } = {},
): Promise<{ token: string; server_url: string; expires_at: string; can_share_screen: boolean }> {
  if (!roomName || !identity) throw new Error("اطلاعات ورود به اتاق کامل نیست.");
  const apiKey = clean(Deno.env.get("LIVEKIT_API_KEY"));
  const apiSecret = clean(Deno.env.get("LIVEKIT_API_SECRET"));
  if (!apiKey || !apiSecret) {
    throw new Error("تنظیمات امن سرویس کلاس آنلاین (LiveKit) هنوز در سرور ثبت نشده است.");
  }

  const ttl = Math.max(60, Math.min(Number(options.ttlSeconds) || 3600, 4 * 3600));
  const now = Math.floor(Date.now() / 1000);
  const tokenBuilder = new AccessToken(apiKey, apiSecret, {
    identity,
    name: clean(displayName).slice(0, 120),
    metadata: JSON.stringify({ role: clean(options.role).slice(0, 40) }),
    ttl: `${ttl}s`,
  });
  const publishSources = options.screenShare
    ? [TrackSource.CAMERA, TrackSource.MICROPHONE, TrackSource.SCREEN_SHARE]
    : [TrackSource.CAMERA, TrackSource.MICROPHONE];
  tokenBuilder.addGrant({
    roomJoin: true,
    room: roomName,
    canPublish: true,
    canSubscribe: true,
    canPublishData: Boolean(options.host),
    canPublishSources: publishSources,
    ...(options.host ? { roomAdmin: true } : {}),
  });
  const token = await tokenBuilder.toJwt();
  return {
    token,
    server_url: getLiveKitWsUrl(),
    expires_at: new Date((now + ttl) * 1000).toISOString(),
    can_share_screen: Boolean(options.screenShare),
  };
}
