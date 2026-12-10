const encoder = new TextEncoder();
const decoder = new TextDecoder();

const MAX_TOKEN_TTL_SECONDS = 600;
const TICKET_TTL_MS = 90_000;
const MAX_MESSAGE_BYTES = 1_000_000;
const MAX_STATE_BYTES = 5_000_000;
const MAX_ROOM_CONNECTIONS = 80;
export const MAX_MESSAGES_PER_WINDOW = 300;
const RATE_WINDOW_MS = 10_000;

function tehranSessionDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Asia/Tehran", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const value = (type) => parts.find((part) => part.type === type)?.value || "";
  return value("year") + "-" + value("month") + "-" + value("day");
}

export class RoomAuthError extends Error {
  constructor(message, status = 401) {
    super(message);
    this.name = "RoomAuthError";
    this.status = status;
  }
}

function base64UrlToBytes(value) {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) throw new Error("Invalid base64url");
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(normalized + "=".repeat((4 - normalized.length % 4) % 4));
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function bytesToBase64Url(bytes) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

async function importHmacKey(secret) {
  if (typeof secret !== "string" || encoder.encode(secret).byteLength < 32) {
    throw new RoomAuthError("Room token service is not configured", 503);
  }
  return crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
}

export function isValidRoomId(roomId) {
  return typeof roomId === "string" && /^[A-Za-z0-9_-]{20,128}$/.test(roomId);
}

export async function verifyRoomToken(token, env, nowMs = Date.now()) {
  if (typeof token !== "string" || token.length > 4096) throw new RoomAuthError("Missing or invalid room token");
  const parts = token.split(".");
  if (parts.length !== 3) throw new RoomAuthError("Malformed room token");

  let header;
  let claims;
  try {
    header = JSON.parse(decoder.decode(base64UrlToBytes(parts[0])));
    claims = JSON.parse(decoder.decode(base64UrlToBytes(parts[1])));
  } catch {
    throw new RoomAuthError("Malformed room token");
  }

  if (header?.alg !== "HS256" || header?.typ !== "JWT") {
    throw new RoomAuthError("Unsupported room token algorithm");
  }

  let valid = false;
  try {
    const key = await importHmacKey(env.ROOM_TOKEN_SECRET);
    valid = await crypto.subtle.verify(
      "HMAC",
      key,
      base64UrlToBytes(parts[2]),
      encoder.encode(parts[0] + "." + parts[1]),
    );
  } catch (error) {
    if (error instanceof RoomAuthError) throw error;
  }
  if (!valid) throw new RoomAuthError("Invalid room token signature");

  const now = Math.floor(nowMs / 1000);
  const expectedIssuer = env.JWT_ISSUER || "frahoosh-classroom";
  const expectedAudience = env.JWT_AUDIENCE || "frahoosh-board";
  const audienceMatches = claims.aud === expectedAudience
    || (Array.isArray(claims.aud) && claims.aud.includes(expectedAudience));

  if (claims.iss !== expectedIssuer || !audienceMatches) throw new RoomAuthError("Invalid room token issuer or audience");
  if (typeof claims.sub !== "string" || claims.sub.length < 1 || claims.sub.length > 128) {
    throw new RoomAuthError("Invalid room token subject");
  }
  if (!isValidRoomId(claims.room)) throw new RoomAuthError("Invalid room identifier");
  if (!["teacher", "student", "manager", "guest"].includes(claims.role)) throw new RoomAuthError("Unsupported classroom role", 403);
  if (!Number.isInteger(claims.iat) || !Number.isInteger(claims.exp)) throw new RoomAuthError("Invalid room token time claims");
  if (claims.iat > now + 30 || claims.exp <= now || claims.exp - claims.iat > MAX_TOKEN_TTL_SECONDS) {
    throw new RoomAuthError("Room token has expired or has an invalid lifetime");
  }
  if (claims.nbf !== undefined && (!Number.isInteger(claims.nbf) || claims.nbf > now + 30)) {
    throw new RoomAuthError("Room token is not active yet");
  }
  if (typeof claims.jti !== "string" || claims.jti.length < 12 || claims.jti.length > 128) {
    throw new RoomAuthError("Room token is missing a valid token ID");
  }

  return {
    userId: claims.sub,
    roomId: claims.room,
    role: claims.role,
    tokenId: claims.jti,
    tokenExpiresAt: claims.exp * 1000,
  };
}

function isAllowedOrigin(origin, env) {
  if (!origin || typeof env.ALLOWED_ORIGINS !== "string") return false;
  return env.ALLOWED_ORIGINS.split(",").map((item) => item.trim()).filter(Boolean).includes(origin);
}

function corsHeaders(origin, env) {
  if (!isAllowedOrigin(origin, env)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    "Vary": "Origin",
  };
}

function jsonResponse(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
  });
}

function errorMessage(ws, code, message, opId) {
  const payload = { type: "error", code, message };
  if (opId) payload.opId = opId;
  try { ws.send(JSON.stringify(payload)); } catch {}
}

function byteLength(value) {
  return encoder.encode(value).byteLength;
}

function isFiniteCoordinate(value) {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 100_000;
}

export function sanitizeChatText(value) {
  if (typeof value !== "string") return "";
  return value.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 2000);
}

export function canPerformMutation(session, type) {
  if (type === "board.item.add") return session?.role !== "guest" && session?.canWrite === true;
  if (["board.page.add", "board.page.select", "board.page.clear", "board.state.replace", "permission.set"].includes(type)) return ["teacher", "manager"].includes(session?.role);
  return type === "board.state.request" || type === "ping";
}

export function validateBoardItem(item) {
  if (!item || typeof item !== "object" || Array.isArray(item)) return false;
  if (!["path", "line", "arrow", "rect", "text", "image"].includes(item.type)) return false;

  if (item.type === "image") {
    return typeof item.src === "string"
      && /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(item.src)
      && item.src.length <= 300_000
      && Number.isFinite(item.width) && item.width > 0 && item.width <= 5000
      && Number.isFinite(item.height) && item.height > 0 && item.height <= 5000;
  }

  if (typeof item.color !== "string" || !/^#[0-9a-f]{6}$/i.test(item.color)) return false;
  if (!Number.isFinite(item.size) || item.size < 1 || item.size > 40) return false;

  if (item.type === "path") {
    return Array.isArray(item.points)
      && item.points.length >= 1
      && item.points.length <= 3000
      && item.points.every((point) => point && isFiniteCoordinate(point.x) && isFiniteCoordinate(point.y))
      && (item.erase === undefined || typeof item.erase === "boolean");
  }
  if (item.type === "line" || item.type === "arrow") {
    return isFiniteCoordinate(item.x1) && isFiniteCoordinate(item.y1)
      && isFiniteCoordinate(item.x2) && isFiniteCoordinate(item.y2);
  }
  if (item.type === "rect") {
    return isFiniteCoordinate(item.x) && isFiniteCoordinate(item.y)
      && isFiniteCoordinate(item.w) && isFiniteCoordinate(item.h);
  }
  if (item.type === "text") {
    return isFiniteCoordinate(item.x) && isFiniteCoordinate(item.y)
      && typeof item.text === "string" && item.text.length <= 1000
      && Number.isFinite(item.fontSize) && item.fontSize >= 10 && item.fontSize <= 160;
  }
  return false;
}

export function validateBoardState(state) {
  if (!state || typeof state !== "object" || Array.isArray(state)) return false;
  if (!Array.isArray(state.pages) || state.pages.length < 1 || state.pages.length > 15) return false;
  if (!Number.isInteger(state.pageIndex) || state.pageIndex < 0 || state.pageIndex >= state.pages.length) return false;
  let totalItems = 0;
  for (const page of state.pages) {
    if (!page || typeof page !== "object" || !Array.isArray(page.items)) return false;
    totalItems += page.items.length;
    if (page.items.length > 3000 || !page.items.every(validateBoardItem)) return false;
  }
  if (totalItems > 5000) return false;
  return byteLength(JSON.stringify(state)) <= MAX_STATE_BYTES;
}

async function sha256Base64Url(value) {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(value));
  return bytesToBase64Url(new Uint8Array(digest));
}

function getState(sql) {
  const row = sql.exec("SELECT revision, state_json FROM room_state WHERE id = 1").toArray()[0];
  return { revision: row.revision, state: JSON.parse(row.state_json) };
}

function persistState(sql, state, revision) {
  const json = JSON.stringify(state);
  if (byteLength(json) > MAX_STATE_BYTES) throw new Error("BOARD_STATE_TOO_LARGE");
  sql.exec(
    "UPDATE room_state SET revision = ?, state_json = ?, updated_at = ? WHERE id = 1",
    revision,
    json,
    Date.now(),
  );
}

export class BoardRoom {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS room_state (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          revision INTEGER NOT NULL,
          state_json TEXT NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS tickets (
          token_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          role TEXT NOT NULL,
          display_name TEXT NOT NULL DEFAULT '',
          expires_at INTEGER NOT NULL
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS used_tokens (
          token_id TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS attendance (
          user_id TEXT PRIMARY KEY,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL,
          first_join_at INTEGER NOT NULL,
          last_join_at INTEGER NOT NULL,
          last_leave_at INTEGER,
          active_since INTEGER,
          last_seen_at INTEGER NOT NULL DEFAULT 0,
          total_duration_ms INTEGER NOT NULL DEFAULT 0,
          join_count INTEGER NOT NULL DEFAULT 0
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS shared_files (
          file_id TEXT PRIMARY KEY,
          object_key TEXT NOT NULL UNIQUE,
          file_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          size_bytes INTEGER NOT NULL,
          uploaded_by TEXT NOT NULL,
          uploaded_at INTEGER NOT NULL
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS processed_operations (
          user_id TEXT NOT NULL,
          op_id TEXT NOT NULL,
          message_type TEXT NOT NULL,
          ack_json TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          PRIMARY KEY (user_id, op_id)
        )
      `);
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS chat_messages (
          id TEXT PRIMARY KEY,
          text TEXT NOT NULL,
          user_id TEXT NOT NULL,
          display_name TEXT NOT NULL,
          role TEXT NOT NULL,
          sent_at INTEGER NOT NULL
        )
      `);
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO room_state (id, revision, state_json, updated_at) VALUES (1, 0, ?, ?)",
        JSON.stringify({ pages: [{ items: [] }], pageIndex: 0 }),
        Date.now(),
      );
    });
  }

  async fetch(request) {
    const url = new URL(request.url);
    if (url.pathname.endsWith("/ticket") && request.method === "POST") return this.createTicket(request);
    if (url.pathname.endsWith("/ws") && request.method === "GET") return this.connectWebSocket(request);
    if (url.pathname.endsWith("/attendance") && request.method === "GET") {
      return jsonResponse({ attendance: this.listAttendance() });
    }
    if (url.pathname.endsWith("/files") && request.method === "GET") {
      return jsonResponse({ files: this.listSharedFiles() });
    }
    if (url.pathname.endsWith("/files") && request.method === "POST") {
      const metadata = await request.json().catch(() => null);
      if (!metadata || !/^[0-9a-f-]{36}$/i.test(metadata.file_id || "")
        || typeof metadata.object_key !== "string" || metadata.object_key.length > 512
        || typeof metadata.file_name !== "string" || !metadata.file_name.trim() || metadata.file_name.length > 180
        || typeof metadata.content_type !== "string" || metadata.content_type.length > 120
        || !Number.isInteger(metadata.size_bytes) || metadata.size_bytes < 1 || metadata.size_bytes > 30 * 1024 * 1024
        || typeof metadata.uploaded_by !== "string" || metadata.uploaded_by.length > 128) {
        return jsonResponse({ error: "Invalid shared file metadata" }, 400);
      }
      this.ctx.storage.sql.exec(
        "INSERT INTO shared_files (file_id, object_key, file_name, content_type, size_bytes, uploaded_by, uploaded_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        metadata.file_id, metadata.object_key, metadata.file_name, metadata.content_type, metadata.size_bytes, metadata.uploaded_by, Date.now(),
      );
      const file = this.getSharedFile(metadata.file_id);
      const { object_key: _objectKey, ...publicFile } = file;
      this.broadcast({ type: "file.shared", file: publicFile });
      return jsonResponse({ ok: true, file });
    }
    const fileMatch = url.pathname.match(/\/files\/([0-9a-f-]{36})$/i);
    if (fileMatch && request.method === "GET") {
      const file = this.getSharedFile(fileMatch[1]);
      return file ? jsonResponse({ file }) : jsonResponse({ error: "File not found" }, 404);
    }
    return new Response("Not found", { status: 404 });
  }

  getSharedFile(fileId) {
    const row = this.ctx.storage.sql.exec(
      "SELECT file_id, object_key, file_name, content_type, size_bytes, uploaded_by, uploaded_at FROM shared_files WHERE file_id = ?",
      fileId,
    ).toArray()[0];
    return row ?? null;
  }

  getProcessedOperation(userId, opId) {
    return this.ctx.storage.sql.exec(
      "SELECT message_type, ack_json FROM processed_operations WHERE user_id = ? AND op_id = ?",
      userId,
      opId,
    ).toArray()[0] ?? null;
  }

  acknowledgeOperation(ws, session, opId, messageType, details = {}) {
    const acknowledgement = { type: "ack", ...(opId ? { opId } : {}), ...details };
    if (opId) {
      const now = Date.now();
      this.ctx.storage.sql.exec(
        "INSERT OR IGNORE INTO processed_operations (user_id, op_id, message_type, ack_json, created_at) VALUES (?, ?, ?, ?, ?)",
        session.userId,
        opId,
        messageType,
        JSON.stringify(acknowledgement),
        now,
      );
      this.ctx.storage.sql.exec("DELETE FROM processed_operations WHERE created_at < ?", now - 7 * 24 * 60 * 60 * 1000);
      const stored = this.getProcessedOperation(session.userId, opId);
      if (stored?.message_type === messageType && stored.ack_json) {
        ws.send(stored.ack_json);
        return;
      }
    }
    ws.send(JSON.stringify(acknowledgement));
  }

  listSharedFiles() {
    return this.ctx.storage.sql.exec(
      "SELECT file_id, file_name, content_type, size_bytes, uploaded_by, uploaded_at FROM shared_files ORDER BY uploaded_at DESC LIMIT 100",
    ).toArray();
  }

  recordAttendanceJoin(session, now = Date.now()) {
    this.ctx.storage.sql.exec(
      `INSERT INTO attendance
        (user_id, display_name, role, first_join_at, last_join_at, last_leave_at, active_since, last_seen_at, total_duration_ms, join_count)
       VALUES (?, ?, ?, ?, ?, NULL, ?, ?, 0, 1)
       ON CONFLICT(user_id) DO UPDATE SET
         display_name = excluded.display_name,
         role = excluded.role,
         total_duration_ms = attendance.total_duration_ms + CASE
           WHEN attendance.active_since IS NOT NULL AND attendance.last_seen_at < excluded.last_seen_at - 60000
           THEN MAX(0, attendance.last_seen_at - attendance.active_since) ELSE 0 END,
         last_leave_at = CASE
           WHEN attendance.active_since IS NOT NULL AND attendance.last_seen_at < excluded.last_seen_at - 60000
           THEN attendance.last_seen_at ELSE attendance.last_leave_at END,
         active_since = CASE
           WHEN attendance.active_since IS NOT NULL AND attendance.last_seen_at < excluded.last_seen_at - 60000
           THEN excluded.active_since ELSE COALESCE(attendance.active_since, excluded.active_since) END,
         last_join_at = excluded.last_join_at,
         last_seen_at = excluded.last_seen_at,
         join_count = attendance.join_count + 1`,
      session.userId, session.displayName, session.role, now, now, now, now,
    );
  }

  recordAttendanceHeartbeat(userId, now = Date.now()) {
    this.ctx.storage.sql.exec("UPDATE attendance SET last_seen_at = ? WHERE user_id = ?", now, userId);
  }

  recordAttendanceLeave(userId, now = Date.now()) {
    this.ctx.storage.sql.exec(
      `UPDATE attendance
       SET last_leave_at = ?,
           total_duration_ms = total_duration_ms + MAX(0, ? - active_since),
           active_since = NULL
       WHERE user_id = ? AND active_since IS NOT NULL`,
      now, now, userId,
    );
  }

  listAttendance() {
    const now = Date.now();
    return this.ctx.storage.sql.exec(
      `SELECT user_id, display_name, role, first_join_at, last_join_at,
              CASE WHEN active_since IS NOT NULL AND last_seen_at < ? - 60000 THEN last_seen_at ELSE last_leave_at END AS last_leave_at,
              total_duration_ms + CASE WHEN active_since IS NULL THEN 0
                WHEN last_seen_at >= ? - 60000 THEN MAX(0, ? - active_since)
                ELSE MAX(0, last_seen_at - active_since) END AS total_duration_ms,
              join_count, CASE WHEN active_since IS NOT NULL AND last_seen_at >= ? - 60000 THEN 'active' ELSE 'offline' END AS status
       FROM attendance
       WHERE role = 'student'
       ORDER BY first_join_at ASC`,
      now, now, now, now,
    ).toArray();
  }

  async createTicket(request) {
    let claims;
    try {
      claims = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid verified claims" }, 400);
    }
    if (!claims || !claims.userId || !claims.roomId || !claims.tokenId
      || !["teacher", "student", "manager", "guest"].includes(claims.role)
      || !Number.isFinite(claims.tokenExpiresAt) || claims.tokenExpiresAt <= Date.now()) {
      return jsonResponse({ error: "Invalid verified claims" }, 400);
    }

    const now = Date.now();
    this.ctx.storage.sql.exec("DELETE FROM used_tokens WHERE expires_at <= ?", now);
    this.ctx.storage.sql.exec("DELETE FROM tickets WHERE expires_at <= ?", now);
    const tokenUse = this.ctx.storage.sql.exec(
      "INSERT INTO used_tokens (token_id, expires_at) VALUES (?, ?) ON CONFLICT(token_id) DO NOTHING RETURNING token_id",
      claims.tokenId,
      claims.tokenExpiresAt,
    ).toArray();
    if (!tokenUse.length) return jsonResponse({ error: "Room token has already been used" }, 409);

    const rawTicket = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
    const ticketHash = await sha256Base64Url(rawTicket);
    const expiresAt = Math.min(now + TICKET_TTL_MS, claims.tokenExpiresAt);
    this.ctx.storage.sql.exec(
      "INSERT INTO tickets (token_hash, user_id, role, display_name, expires_at) VALUES (?, ?, ?, ?, ?)",
      ticketHash,
      claims.userId,
      claims.role,
      String(claims.displayName || claims.userId).slice(0, 80),
      expiresAt,
    );
    return jsonResponse({ ticket: rawTicket, roomId: claims.roomId, expiresAt });
  }

  async connectWebSocket(request) {
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return new Response("Expected WebSocket upgrade", { status: 426 });
    }
    const url = new URL(request.url);
    const ticket = url.searchParams.get("ticket");
    if (!ticket || ticket.length > 128) return jsonResponse({ error: "Missing connection ticket" }, 401);

    const ticketHash = await sha256Base64Url(ticket);
    const now = Date.now();
    const rows = this.ctx.storage.sql.exec(
      "DELETE FROM tickets WHERE token_hash = ? AND expires_at > ? RETURNING user_id, role, display_name",
      ticketHash,
      now,
    ).toArray();
    const ticketRow = rows[0];
    if (!ticketRow) return jsonResponse({ error: "Ticket expired or already used" }, 401);

    const currentSockets = this.ctx.getWebSockets();
    if (currentSockets.length >= MAX_ROOM_CONNECTIONS) {
      return jsonResponse({ error: "Room is at its prototype connection limit" }, 429);
    }

    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    const session = {
      userId: ticketRow.user_id,
      role: ticketRow.role,
      displayName: ticketRow.display_name || ticketRow.user_id,
      canWrite: ticketRow.role === "teacher" || ticketRow.role === "manager",
      rateWindow: [],
    };
    server.serializeAttachment(session);
    this.recordAttendanceJoin(session, now);

    server.send(JSON.stringify({ type: "session.info", userId: session.userId, role: session.role, displayName: session.displayName, canWrite: session.canWrite }));
    server.send(JSON.stringify({ type: "participants.snapshot", participants: this.listParticipants() }));
    const current = getState(this.ctx.storage.sql);
    server.send(JSON.stringify({ type: "board.snapshot", revision: current.revision, state: current.state }));
    server.send(JSON.stringify({ type: "chat.snapshot", messages: this.listChatMessages() }));
    this.broadcast({ type: "participant.joined", participant: { userId: session.userId, role: session.role, displayName: session.displayName, canWrite: session.canWrite } }, server);
    return new Response(null, {
      status: 101,
      webSocket: client,
      headers: { "Sec-WebSocket-Protocol": "frahoosh-board-v1" },
    });
  }

  webSocketMessage(ws, message) {
    const session = ws.deserializeAttachment();
    if (!session) {
      ws.close(1008, "Missing session");
      return;
    }
    const text = typeof message === "string" ? message : decoder.decode(message);
    if (byteLength(text) > MAX_MESSAGE_BYTES) {
      errorMessage(ws, "MESSAGE_TOO_LARGE", "پیام تخته بیش از حد بزرگ است.");
      return;
    }

    const now = Date.now();
    const recent = (session.rateWindow || []).filter((stamp) => now - stamp < RATE_WINDOW_MS);
    if (recent.length >= MAX_MESSAGES_PER_WINDOW) {
      errorMessage(ws, "RATE_LIMITED", "سرعت ارسال پیام بیش از حد مجاز است.");
      return;
    }
    recent.push(now);
    session.rateWindow = recent;
    ws.serializeAttachment(session);

    let messageData;
    try {
      messageData = JSON.parse(text);
    } catch {
      errorMessage(ws, "INVALID_JSON", "قالب پیام معتبر نیست.");
      return;
    }
    if (!messageData || typeof messageData !== "object" || Array.isArray(messageData)) {
      errorMessage(ws, "INVALID_MESSAGE", "پیام معتبر نیست.");
      return;
    }

    const opId = typeof messageData.opId === "string" && messageData.opId.length
      ? messageData.opId.slice(0, 80) : undefined;
    const idempotentTypes = ["chat.send", "board.item.add", "board.page.add", "board.page.select", "board.page.clear", "board.state.replace", "permission.set"];
    if (opId && idempotentTypes.includes(messageData.type)) {
      const previous = this.getProcessedOperation(session.userId, opId);
      if (previous) {
        if (previous.message_type !== messageData.type) {
          return errorMessage(ws, "OP_ID_CONFLICT", "شناسهٔ عملیات قبلاً برای درخواست دیگری استفاده شده است.", opId);
        }
        ws.send(previous.ack_json);
        return;
      }
    }
    if (messageData.type === "ping") {
      this.recordAttendanceHeartbeat(session.userId, now);
      ws.send(JSON.stringify({ type: "pong", at: now }));
      this.broadcast({ type: "participants.snapshot", participants: this.listParticipants() });
      return;
    }
    if (messageData.type === "board.state.request") {
      const current = getState(this.ctx.storage.sql);
      ws.send(JSON.stringify({ type: "board.snapshot", revision: current.revision, state: current.state }));
      return;
    }

    if (messageData.type === "chat.send") {
      if (typeof messageData.text !== "string") return errorMessage(ws, "INVALID_CHAT", "متن پیام معتبر نیست.", opId);
      const text = sanitizeChatText(messageData.text);
      if (!text) return errorMessage(ws, "EMPTY_CHAT", "پیام خالی است.", opId);
      const chatMessage = {
        id: crypto.randomUUID(),
        text,
        userId: session.userId,
        displayName: session.displayName,
        role: session.role,
        sentAt: now,
      };
      this.ctx.storage.sql.exec("DELETE FROM chat_messages WHERE sent_at < ?", now - 24 * 60 * 60 * 1000);
      this.ctx.storage.sql.exec(
        "INSERT INTO chat_messages (id, text, user_id, display_name, role, sent_at) VALUES (?, ?, ?, ?, ?, ?)",
        chatMessage.id, chatMessage.text, chatMessage.userId, chatMessage.displayName, chatMessage.role, chatMessage.sentAt,
      );
      this.ctx.storage.sql.exec("DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY sent_at DESC LIMIT 100)");
      this.broadcast({ type: "chat.message", message: chatMessage });
      this.acknowledgeOperation(ws, session, opId, messageData.type);
      return;
    }

    if (messageData.type === "board.item.add") {
      if (!canPerformMutation(session, "board.item.add")) return errorMessage(ws, "WRITE_FORBIDDEN", "اجازهٔ نوشتن روی تخته برای این حساب فعال نیست.", opId);
      const pageIndex = messageData.pageIndex;
      if (!Number.isInteger(pageIndex) || !validateBoardItem(messageData.item)) {
        return errorMessage(ws, "INVALID_BOARD_ITEM", "محتوای ارسالی تخته معتبر نیست.", opId);
      }
      const current = getState(this.ctx.storage.sql);
      if (pageIndex < 0 || pageIndex >= current.state.pages.length) {
        return errorMessage(ws, "INVALID_PAGE", "صفحهٔ انتخاب‌شده وجود ندارد.", opId);
      }
      current.state.pages[pageIndex].items.push(messageData.item);
      const revision = current.revision + 1;
      try {
        persistState(this.ctx.storage.sql, current.state, revision);
      } catch {
        return errorMessage(ws, "BOARD_STATE_TOO_LARGE", "حجم تخته به سقف آزمایشی رسیده است.", opId);
      }
      this.broadcast({ type: "board.item.add", pageIndex, item: messageData.item, revision, actorId: session.userId }, ws);
      this.acknowledgeOperation(ws, session, opId, messageData.type, { revision });
      return;
    }

    if (messageData.type === "board.page.add") {
      if (!canPerformMutation(session, "board.page.add")) return errorMessage(ws, "TEACHER_ONLY", "افزودن صفحه فقط برای دبیر مجاز است.", opId);
      const current = getState(this.ctx.storage.sql);
      if (current.state.pages.length >= 15) return errorMessage(ws, "PAGE_LIMIT", "حداکثر ۱۵ صفحه برای هر تخته مجاز است.", opId);
      current.state.pages.push({ items: [] });
      current.state.pageIndex = current.state.pages.length - 1;
      const revision = current.revision + 1;
      persistState(this.ctx.storage.sql, current.state, revision);
      this.broadcast({ type: "board.page.add", state: current.state, revision, actorId: session.userId }, ws);
      this.acknowledgeOperation(ws, session, opId, messageData.type, { revision });
      return;
    }

    if (messageData.type === "board.page.select") {
      if (!canPerformMutation(session, "board.page.select")) return errorMessage(ws, "TEACHER_ONLY", "تغییر صفحه فقط برای دبیر مجاز است.", opId);
      const current = getState(this.ctx.storage.sql);
      const pageIndex = messageData.pageIndex;
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= current.state.pages.length) {
        return errorMessage(ws, "INVALID_PAGE", "صفحهٔ انتخاب‌شده وجود ندارد.", opId);
      }
      current.state.pageIndex = pageIndex;
      const revision = current.revision + 1;
      persistState(this.ctx.storage.sql, current.state, revision);
      this.broadcast({ type: "board.snapshot", state: current.state, revision, actorId: session.userId }, ws);
      this.acknowledgeOperation(ws, session, opId, messageData.type, { revision });
      return;
    }

    if (messageData.type === "board.page.clear") {
      if (!canPerformMutation(session, "board.page.clear")) return errorMessage(ws, "TEACHER_ONLY", "پاک‌کردن صفحه فقط برای دبیر مجاز است.", opId);
      const current = getState(this.ctx.storage.sql);
      const pageIndex = messageData.pageIndex;
      if (!Number.isInteger(pageIndex) || pageIndex < 0 || pageIndex >= current.state.pages.length) {
        return errorMessage(ws, "INVALID_PAGE", "صفحهٔ انتخاب‌شده وجود ندارد.", opId);
      }
      current.state.pages[pageIndex].items = [];
      const revision = current.revision + 1;
      persistState(this.ctx.storage.sql, current.state, revision);
      this.broadcast({ type: "board.page.clear", pageIndex, revision, actorId: session.userId }, ws);
      this.acknowledgeOperation(ws, session, opId, messageData.type, { revision });
      return;
    }

    if (messageData.type === "board.state.replace") {
      if (!canPerformMutation(session, "board.state.replace")) return errorMessage(ws, "TEACHER_ONLY", "بازنشانی یا بازگردانی کامل تخته فقط برای دبیر مجاز است.", opId);
      if (!validateBoardState(messageData.state)) return errorMessage(ws, "INVALID_BOARD_STATE", "وضعیت جدید تخته معتبر نیست.", opId);
      const current = getState(this.ctx.storage.sql);
      const revision = current.revision + 1;
      persistState(this.ctx.storage.sql, messageData.state, revision);
      this.broadcast({ type: "board.snapshot", state: messageData.state, revision, actorId: session.userId }, ws);
      this.acknowledgeOperation(ws, session, opId, messageData.type, { revision });
      return;
    }

    if (messageData.type === "permission.set") {
      if (!canPerformMutation(session, "permission.set")) return errorMessage(ws, "TEACHER_ONLY", "تغییر مجوز نوشتن فقط برای دبیر مجاز است.", opId);
      if (typeof messageData.userId !== "string" || messageData.userId.length > 128 || typeof messageData.canWrite !== "boolean") {
        return errorMessage(ws, "INVALID_PERMISSION", "درخواست تغییر مجوز معتبر نیست.", opId);
      }
      let matched = false;
      for (const connected of this.ctx.getWebSockets()) {
        const attachment = connected.deserializeAttachment();
        if (attachment?.userId === messageData.userId && attachment.role === "student") {
          attachment.canWrite = messageData.canWrite;
          connected.serializeAttachment(attachment);
          matched = true;
        }
      }
      this.broadcast({ type: "permission.updated", userId: messageData.userId, canWrite: messageData.canWrite });
      this.acknowledgeOperation(ws, session, opId, messageData.type, { updated: matched });
      return;
    }

    errorMessage(ws, "UNKNOWN_MESSAGE", "نوع پیام پشتیبانی نمی‌شود.", opId);
  }

  listChatMessages(now = Date.now()) {
    const cutoff = now - 24 * 60 * 60 * 1000;
    this.ctx.storage.sql.exec("DELETE FROM chat_messages WHERE sent_at < ?", cutoff);
    return this.ctx.storage.sql.exec(
      "SELECT id, text, user_id AS userId, display_name AS displayName, role, sent_at AS sentAt FROM chat_messages ORDER BY sent_at DESC LIMIT 100",
    ).toArray().reverse();
  }

  listParticipants() {
    const unique = new Map();
    for (const row of this.listAttendance()) {
      unique.set(row.user_id, {
        userId: row.user_id,
        role: "student",
        displayName: row.display_name,
        canWrite: false,
        status: row.status,
      });
    }
    for (const socket of this.ctx.getWebSockets()) {
      const session = socket.deserializeAttachment();
      if (!session) continue;
      unique.set(session.userId, {
        userId: session.userId,
        role: session.role,
        displayName: session.displayName || session.userId,
        canWrite: ["teacher", "manager"].includes(session.role) || session.canWrite === true,
        status: "active",
      });
    }
    return [...unique.values()];
  }

  broadcast(payload, except = null) {
    const serialized = JSON.stringify(payload);
    for (const socket of this.ctx.getWebSockets()) {
      if (socket === except) continue;
      try { socket.send(serialized); } catch {}
    }
  }

  webSocketClose(ws, code, reason) {
    const session = ws.deserializeAttachment();
    const remaining = this.ctx.getWebSockets().filter((socket) => socket !== ws);
    if (session?.userId) {
      const sameUserStillConnected = remaining.some((socket) =>
        socket.deserializeAttachment()?.userId === session.userId
      );
      if (!sameUserStillConnected) {
        this.recordAttendanceLeave(session.userId);
        this.broadcast({ type: "participant.left", userId: session.userId });
        this.broadcast({ type: "participants.snapshot", participants: this.listParticipants() });
      }
    }

    if (["teacher", "manager"].includes(session?.role) && !remaining.some((socket) =>
      ["teacher", "manager"].includes(socket.deserializeAttachment()?.role)
    )) {
      for (const socket of remaining) {
        const attachment = socket.deserializeAttachment();
        if (attachment?.role === "student" && attachment.canWrite) {
          attachment.canWrite = false;
          socket.serializeAttachment(attachment);
          this.broadcast({ type: "permission.updated", userId: attachment.userId, canWrite: false });
        }
      }
    }
    try { if (code !== 1006) ws.close(code, reason); } catch {}
  }

  webSocketError(ws) {
    try { ws.close(1011, "WebSocket error"); } catch {}
  }
}

async function authorizeSharedFileRequest(request, env, body, requiredRole = "") {
  const bearer = (request.headers.get("Authorization") || "").match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
  if (!bearer) return { error: "نشست معتبر فراهوش لازم است.", status: 401 };
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return { error: "اتصال امن به سامانهٔ فراهوش تنظیم نشده است.", status: 503 };
  const onlineClassId = Number(body.room_id);
  const scheduleEntryId = Number(body.schedule_entry_id);
  if (!Number.isSafeInteger(onlineClassId) || onlineClassId < 1 || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1) {
    return { error: "کلاس و زنگ انتخاب‌شده معتبر نیست.", status: 400 };
  }
  const requestedRole = typeof body.active_role === "string" ? body.active_role.trim() : "";
  if (requestedRole && !["teacher", "student", "manager"].includes(requestedRole)) return { error: "نقش انتخاب‌شده معتبر نیست.", status: 400 };
  const upstream = await fetch(env.SUPABASE_URL.replace(/\/+$/, "") + "/functions/v1/classroom-authorize", {
    method: "POST",
    headers: { "Content-Type": "application/json", "apikey": env.SUPABASE_PUBLISHABLE_KEY, "Authorization": "Bearer " + bearer },
    body: JSON.stringify({ room_id: onlineClassId, schedule_entry_id: scheduleEntryId, ...(requestedRole ? { active_role: requestedRole } : {}) }),
  });
  const authorization = await upstream.json().catch(() => ({}));
  if (!upstream.ok || authorization?.ok !== true || Number(authorization.room?.id) !== onlineClassId
    || Number(authorization.room?.schedule_entry_id) !== scheduleEntryId) {
    return { error: authorization?.message || "مجوز این کلاس در فراهوش تأیید نشد.", status: upstream.status || 403 };
  }
  const rawRole = String(authorization.profile?.role || "").trim().toLocaleLowerCase("fa");
  const role = ["teacher", "دبیر", "معلم"].some(value => rawRole.includes(value)) ? "teacher"
    : ["student", "دانش‌آموز", "دانش آموز"].some(value => rawRole.includes(value)) ? "student"
      : ["manager", "مدیر", "مدیریت"].some(value => rawRole.includes(value)) ? "manager" : "";
  if (!role || (requiredRole && role !== requiredRole)) return { error: requiredRole === "teacher" ? "این عملیات فقط برای دبیر مجاز است." : "نقش حساب برای این عملیات مجاز نیست.", status: 403 };
  const schoolId = String(authorization.profile?.tenant_school_id || "").trim();
  if (!schoolId) return { error: "شناسهٔ مدرسه در مجوز معتبر نیست.", status: 403 };
  const authUserId = String(authorization.profile?.user_id || "").trim();
  if (!authUserId) return { error: "شناسهٔ حساب تأییدشده موجود نیست.", status: 403 };
  const roomId = await sha256Base64Url("frahoosh-board-v1:" + schoolId + ":" + tehranSessionDate() + ":" + scheduleEntryId + ":" + onlineClassId);
  const stableUserId = await sha256Base64Url("frahoosh-board-user-v1:" + schoolId + ":" + authUserId);
  const displayName = String(authorization.profile?.display_name || authorization.profile?.username || role)
    .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, "")
    .replace(/\s+/g, " ").trim().slice(0, 80) || role;
  return { bearer, onlineClassId, scheduleEntryId, authorization, role, schoolId, authUserId, roomId, stableUserId, displayName };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const headers = corsHeaders(origin, env);

    if (request.method === "OPTIONS") {
      if (!isAllowedOrigin(origin, env)) return new Response("Origin not allowed", { status: 403 });
      return new Response(null, { status: 204, headers });
    }

    if (url.pathname === "/health" && request.method === "GET") {
      return jsonResponse({ ok: true, service: "frahoosh-board-collaboration", mode: "supabase-schedule-authorized" });
    }

    if (url.pathname === "/api/files/upload" && request.method === "POST") {
      if (origin && !isAllowedOrigin(origin, env)) return jsonResponse({ error: "Origin not allowed" }, 403, headers);
      if (!env.BOARD_FILES || typeof env.BOARD_FILES.put !== "function") return jsonResponse({ error: "ذخیره‌سازی امن فایل در سرویس فعال نشده است." }, 503, headers);
      const contentLength = Number(request.headers.get("Content-Length") || 0);
      if (contentLength > 31 * 1024 * 1024) return jsonResponse({ error: "حداکثر حجم فایل ۳۰ مگابایت است." }, 413, headers);
      try {
        const form = await request.formData();
        const file = form.get("file");
        const auth = await authorizeSharedFileRequest(request, env, {
          room_id: form.get("room_id"), schedule_entry_id: form.get("schedule_entry_id"), active_role: "teacher",
        }, "teacher");
        if (auth.error) return jsonResponse({ error: auth.error }, auth.status, headers);
        if (!file || typeof file.size !== "number" || typeof file.stream !== "function" || file.size < 1 || file.size > 30 * 1024 * 1024) {
          return jsonResponse({ error: "فایل انتخاب‌شده معتبر نیست یا از ۳۰ مگابایت بیشتر است." }, 400, headers);
        }
        const allowedTypes = new Set([
          "application/pdf", "image/png", "image/jpeg", "image/webp", "text/plain", "text/csv",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/vnd.openxmlformats-officedocument.presentationml.presentation",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        ]);
        const contentType = String(file.type || "application/octet-stream").toLowerCase();
        if (!allowedTypes.has(contentType)) return jsonResponse({ error: "این نوع فایل برای اشتراک‌گذاری مجاز نیست." }, 415, headers);
        const fileName = String(file.name || "class-file").split("/").pop().split(String.fromCharCode(92)).pop().replace(/[\u0000-\u001f\u007f]/g, "_").replace(/\s+/g, " ").trim().slice(0, 180) || "class-file";
        const fileId = crypto.randomUUID();
        const schoolHash = await sha256Base64Url(auth.schoolId);
        const objectKey = schoolHash + "/" + auth.roomId + "/" + fileId;
        await env.BOARD_FILES.put(objectKey, file.stream(), {
          httpMetadata: { contentType: "application/octet-stream", contentDisposition: "attachment" },
          customMetadata: { schoolHash, roomId: auth.roomId, fileId, uploadedBy: auth.stableUserId },
        });
        const room = env.BOARD_ROOMS.getByName(auth.roomId);
        const stored = await room.fetch(new Request("https://board-room.internal/files", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            file_id: fileId, object_key: objectKey, file_name: fileName, content_type: contentType,
            size_bytes: file.size, uploaded_by: auth.stableUserId,
          }),
        }));
        const storedPayload = await stored.json().catch(() => ({}));
        if (!stored.ok || !storedPayload.file) {
          await env.BOARD_FILES.delete(objectKey);
          return jsonResponse({ error: "ثبت فایل در فهرست کلاس انجام نشد." }, 503, headers);
        }
        const { object_key: _objectKey, ...publicFile } = storedPayload.file;
        return jsonResponse({ ok: true, file: publicFile }, 201, headers);
      } catch (error) {
        return jsonResponse({ error: error instanceof Error ? error.message : "بارگذاری فایل ناموفق بود." }, 503, headers);
      }
    }

    if (url.pathname === "/api/files/list" && request.method === "POST") {
      if (origin && !isAllowedOrigin(origin, env)) return jsonResponse({ error: "Origin not allowed" }, 403, headers);
      try {
        const body = await request.json().catch(() => ({}));
        const auth = await authorizeSharedFileRequest(request, env, body);
        if (auth.error) return jsonResponse({ error: auth.error }, auth.status, headers);
        const room = env.BOARD_ROOMS.getByName(auth.roomId);
        const response = await room.fetch(new Request("https://board-room.internal/files", { method: "GET" }));
        const payload = await response.json().catch(() => ({}));
        return jsonResponse({ ok: true, files: payload.files || [] }, response.status, headers);
      } catch {
        return jsonResponse({ error: "فهرست فایل‌های کلاس دریافت نشد." }, 503, headers);
      }
    }

    const fileDownloadMatch = url.pathname.match(/^\/api\/files\/([0-9a-f-]{36})$/i);
    if (fileDownloadMatch && request.method === "GET") {
      if (origin && !isAllowedOrigin(origin, env)) return jsonResponse({ error: "Origin not allowed" }, 403, headers);
      if (!env.BOARD_FILES || typeof env.BOARD_FILES.get !== "function") return jsonResponse({ error: "ذخیره‌سازی فایل فعال نیست." }, 503, headers);
      try {
        const auth = await authorizeSharedFileRequest(request, env, {
          room_id: url.searchParams.get("room_id"), schedule_entry_id: url.searchParams.get("schedule_entry_id"), active_role: url.searchParams.get("active_role") || "",
        });
        if (auth.error) return jsonResponse({ error: auth.error }, auth.status, headers);
        const room = env.BOARD_ROOMS.getByName(auth.roomId);
        const metadataResponse = await room.fetch(new Request("https://board-room.internal/files/" + fileDownloadMatch[1], { method: "GET" }));
        const metadataPayload = await metadataResponse.json().catch(() => ({}));
        if (!metadataResponse.ok || !metadataPayload.file?.object_key) return jsonResponse({ error: "فایل در این کلاس پیدا نشد." }, 404, headers);
        const object = await env.BOARD_FILES.get(metadataPayload.file.object_key);
        if (!object) return jsonResponse({ error: "محتوای فایل پیدا نشد." }, 404, headers);
        const safeName = encodeURIComponent(metadataPayload.file.file_name || "class-file");
        return new Response(object.body, {
          status: 200,
          headers: {
            ...headers, "Content-Type": "application/octet-stream",
            "Content-Disposition": "attachment; filename*=UTF-8''" + safeName,
            "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
          },
        });
      } catch {
        return jsonResponse({ error: "دریافت فایل کلاس ناموفق بود." }, 503, headers);
      }
    }

    if (url.pathname === "/api/attendance" && request.method === "POST") {
      if (origin && !isAllowedOrigin(origin, env)) return jsonResponse({ error: "Origin not allowed" }, 403, headers);
      const bearer = (request.headers.get("Authorization") || "").match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
      if (!bearer) return jsonResponse({ error: "نشست معتبر فراهوش لازم است." }, 401, headers);
      if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return jsonResponse({ error: "اتصال امن به سامانهٔ فراهوش تنظیم نشده است." }, 503, headers);
      try {
        const body = await request.json().catch(() => ({}));
        const onlineClassId = Number(body.room_id);
        const scheduleEntryId = Number(body.schedule_entry_id);
        if (!Number.isSafeInteger(onlineClassId) || onlineClassId < 1 || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1) {
          return jsonResponse({ error: "کلاس و زنگ انتخاب‌شده معتبر نیست." }, 400, headers);
        }
        const authResponse = await fetch(env.SUPABASE_URL.replace(/\/+$/, "") + "/functions/v1/classroom-authorize", {
          method: "POST",
          headers: { "Content-Type": "application/json", "apikey": env.SUPABASE_PUBLISHABLE_KEY, "Authorization": "Bearer " + bearer },
          body: JSON.stringify({ room_id: onlineClassId, schedule_entry_id: scheduleEntryId, active_role: "teacher" }),
        });
        const authorization = await authResponse.json().catch(() => ({}));
        if (!authResponse.ok || authorization?.ok !== true || Number(authorization.room?.id) !== onlineClassId
          || Number(authorization.room?.schedule_entry_id) !== scheduleEntryId) {
          return jsonResponse({ error: authorization?.message || "دسترسی گزارش این کلاس تأیید نشد." }, authResponse.status || 403, headers);
        }
        const rawRole = String(authorization.profile?.role || "").trim().toLocaleLowerCase("fa");
        if (!["teacher", "دبیر", "معلم"].some((value) => rawRole.includes(value))) {
          return jsonResponse({ error: "گزارش حضور و غیاب فقط برای دبیر همان کلاس مجاز است." }, 403, headers);
        }
        const schoolId = String(authorization.profile?.tenant_school_id || "").trim();
        if (!schoolId) return jsonResponse({ error: "شناسهٔ مدرسه در مجوز معتبر نیست." }, 403, headers);
        const roomId = await sha256Base64Url("frahoosh-board-v1:" + schoolId + ":" + tehranSessionDate() + ":" + scheduleEntryId + ":" + onlineClassId);
        const room = env.BOARD_ROOMS.getByName(roomId);
        const report = await room.fetch(new Request("https://board-room.internal/attendance", { method: "GET" }));
        const payload = await report.json().catch(() => ({}));
        return jsonResponse({ ok: true, attendance: payload.attendance || [], room: authorization.room }, report.status, headers);
      } catch {
        return jsonResponse({ error: "دریافت گزارش حضور و غیاب ناموفق بود." }, 503, headers);
      }
    }

    if (url.pathname === "/api/tickets" && request.method === "POST") {
      if (origin && !isAllowedOrigin(origin, env)) return jsonResponse({ error: "Origin not allowed" }, 403, headers);
      try {
      const body = await request.json().catch(() => ({}));
      if (body?.guest_token) {
        const guestToken = String(body.guest_token || "");
        const guestName = String(body.guest_name || "").trim();
        const guestSessionId = String(body.guest_session_id || "");
        const meetingId = String(body.meeting_id || "").trim();
        if (!/^[A-Za-z0-9_-]{43}$/.test(guestToken)
          || !/^[0-9a-f-]{36}$/i.test(meetingId)
          || !/^[A-Za-z0-9_-]{20,80}$/.test(guestSessionId)
          || guestName.length < 3 || guestName.split(/\s+/).length < 2) {
          return jsonResponse({ error: "اطلاعات دعوت مهمان برای تخته معتبر نیست." }, 400, headers);
        }
        if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
          return jsonResponse({ error: "اتصال امن به سامانهٔ فراهوش تنظیم نشده است." }, 503, headers);
        }
        try {
          const upstream = await fetch(env.SUPABASE_URL.replace(/\/+$/, "") + "/functions/v1/classroom-realtime-token", {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: env.SUPABASE_PUBLISHABLE_KEY },
            body: JSON.stringify({ guest_token: guestToken, guest_name: guestName, guest_session_id: guestSessionId }),
          });
          const authorization = await upstream.json().catch(() => ({}));
          if (!upstream.ok || authorization?.ok !== true || authorization.profile?.role !== "guest" || String(authorization.room?.id || "") !== meetingId) {
            return jsonResponse({ error: authorization?.message || "مجوز مهمان برای تخته تأیید نشد." }, upstream.status || 403, headers);
          }
          const schoolId = String(authorization.profile?.tenant_school_id || "").trim();
          const roomName = String(authorization.room?.cloudflare_meeting_id || "").trim();
          if (!schoolId || !/^frahoosh-[A-Za-z0-9_-]{20,128}$/.test(roomName)) {
            return jsonResponse({ error: "هویت مدرسه یا اتاق امن مهمان معتبر نیست." }, 403, headers);
          }
          const stableUserId = await sha256Base64Url("frahoosh-board-guest-v1:" + schoolId + ":" + guestSessionId);
          const roomId = await sha256Base64Url("frahoosh-board-ad-hoc-v1:" + schoolId + ":" + meetingId);
          const claims = {
            userId: stableUserId,
            displayName: guestName.slice(0, 80),
            role: "guest",
            roomId,
            tokenId: crypto.randomUUID(),
            tokenExpiresAt: Date.now() + TICKET_TTL_MS,
          };
          const room = env.BOARD_ROOMS.getByName(roomId);
          const ticketResponse = await room.fetch(new Request("https://board-room.internal/ticket", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(claims),
          }));
          const ticketPayload = await ticketResponse.json().catch(() => ({}));
          return jsonResponse({ ...ticketPayload, profile: { display_name: guestName, role: "guest" }, room: authorization.room, role: "guest" }, ticketResponse.status, headers);
        } catch (error) {
          return jsonResponse({ error: error instanceof Error ? error.message : "صدور بلیت تخته برای مهمان ناموفق بود." }, 503, headers);
        }
      }
      const authorizationHeader = request.headers.get("Authorization") || "";
      const bearer = authorizationHeader.match(/^Bearer ([A-Za-z0-9_.-]+)$/)?.[1];
      if (!bearer) return jsonResponse({ error: "نشست معتبر فراهوش لازم است." }, 401, headers);
      if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) {
        return jsonResponse({ error: "اتصال امن به سامانهٔ فراهوش تنظیم نشده است." }, 503, headers);
      }
      if (body?.meeting_id) {
          const meetingId = String(body.meeting_id || "").trim();
          const joinCode = String(body.join_code || "").trim();
          const requestedRole = String(body.active_role || "").trim();
          if (!/^[0-9a-f-]{36}$/i.test(meetingId) || joinCode.length < 6
            || !["teacher", "manager"].includes(requestedRole)) {
            return jsonResponse({ error: "شناسه یا مجوز جلسه اختصاصی معتبر نیست." }, 400, headers);
          }
          const upstream = await fetch(env.SUPABASE_URL.replace(/\/+$/, "") + "/functions/v1/classroom-realtime-token", {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: env.SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + bearer },
            body: JSON.stringify({ meeting_id: meetingId, join_code: joinCode, active_role: requestedRole }),
          });
          const authorization = await upstream.json().catch(() => ({}));
          if (!upstream.ok || authorization?.ok !== true || String(authorization.room?.id) !== meetingId) {
            return jsonResponse({ error: authorization?.message || "مجوز جلسه اختصاصی تأیید نشد." }, upstream.status || 403, headers);
          }
          const role = String(authorization.profile?.role || "").trim().toLocaleLowerCase("fa");
          if (role !== requestedRole || !["teacher", "manager"].includes(role)) {
            return jsonResponse({ error: "فقط مدیر و دبیر مجاز به استفاده از تخته این جلسه هستند." }, 403, headers);
          }
          const schoolId = String(authorization.profile?.tenant_school_id || "").trim();
          const authUserId = String(authorization.profile?.user_id || "").trim();
          const roomName = String(authorization.room?.cloudflare_meeting_id || "").trim();
          if (!schoolId || !authUserId || !/^frahoosh-[A-Za-z0-9_-]{20,128}$/.test(roomName)) {
            return jsonResponse({ error: "هویت مدرسه یا اتاق امن جلسه معتبر نیست." }, 403, headers);
          }
          const stableUserId = await sha256Base64Url("frahoosh-board-user-v1:" + schoolId + ":" + authUserId);
          const roomId = await sha256Base64Url("frahoosh-board-ad-hoc-v1:" + schoolId + ":" + meetingId);
          const displayName = String(authorization.profile?.display_name || role)
            .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, "")
            .replace(/\s+/g, " ").trim().slice(0, 80) || role;
          const claims = { userId: stableUserId, displayName, role, roomId, tokenId: crypto.randomUUID(), tokenExpiresAt: Date.now() + TICKET_TTL_MS };
          const room = env.BOARD_ROOMS.getByName(roomId);
          const ticketResponse = await room.fetch(new Request("https://board-room.internal/ticket", {
            method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(claims),
          }));
          const ticketPayload = await ticketResponse.json().catch(() => ({}));
          return jsonResponse({
            ...ticketPayload, profile: { display_name: displayName, role }, room: authorization.room, role,
          }, ticketResponse.status, headers);
        }
        const onlineClassId = Number(body.room_id);
        const scheduleEntryId = Number(body.schedule_entry_id);
        if (!Number.isSafeInteger(onlineClassId) || onlineClassId < 1
          || !Number.isSafeInteger(scheduleEntryId) || scheduleEntryId < 1) {
          return jsonResponse({ error: "کلاس و زنگ انتخاب‌شده معتبر نیست." }, 400, headers);
        }
        const requestedRole = typeof body.active_role === "string" ? body.active_role.trim() : "";
        if (requestedRole && !["teacher", "student", "manager"].includes(requestedRole)) {
          return jsonResponse({ error: "نقش انتخاب‌شده برای تخته معتبر نیست." }, 400, headers);
        }

        const authResponse = await fetch(env.SUPABASE_URL.replace(/\/+$/, "") + "/functions/v1/classroom-authorize", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": env.SUPABASE_PUBLISHABLE_KEY,
            "Authorization": "Bearer " + bearer,
          },
          body: JSON.stringify({
            room_id: onlineClassId,
            schedule_entry_id: scheduleEntryId,
            ...(requestedRole ? { active_role: requestedRole } : {}),
          }),
        });
        const authorization = await authResponse.json().catch(() => ({}));
        if (!authResponse.ok || authorization?.ok !== true || !authorization?.room) {
          return jsonResponse({
            error: authorization?.message || "مجوز ورود به این زنگ در فراهوش تأیید نشد.",
            service_disabled: authorization?.service_disabled === true,
          }, authResponse.status || 403, headers);
        }
        if (Number(authorization.room.id) !== onlineClassId
          || Number(authorization.room.schedule_entry_id) !== scheduleEntryId) {
          return jsonResponse({ error: "کلاس و زنگ تأییدشده با درخواست یکسان نیست." }, 403, headers);
        }

        const rawRole = String(authorization.profile?.role || "").trim().toLocaleLowerCase("fa");
        const role = ["teacher", "دبیر", "معلم"].some((value) => rawRole.includes(value))
          ? "teacher"
          : ["student", "دانش‌آموز", "دانش آموز"].some((value) => rawRole.includes(value))
            ? "student"
            : ["manager", "مدیر", "مدیریت"].some((value) => rawRole.includes(value))
              ? "manager" : "";
        if (!role) return jsonResponse({ error: "فقط دبیر، مدیر مدرسه و دانش‌آموز مجاز به ورود به تخته هستند." }, 403, headers);

        const schoolId = String(authorization.profile?.tenant_school_id || "").trim();
        if (!schoolId || schoolId.length > 128) {
          return jsonResponse({ error: "شناسهٔ مدرسه در مجوز معتبر نیست؛ برای جلوگیری از تداخل اطلاعات مدارس، اتصال تخته متوقف شد." }, 403, headers);
        }
        const authenticatedUserId = String(authorization.profile?.user_id || "").trim();
        if (!authenticatedUserId) return jsonResponse({ error: "شناسهٔ حساب تأییدشده در مجوز کلاس موجود نیست." }, 403, headers);
        const stableUserId = await sha256Base64Url("frahoosh-board-user-v1:" + schoolId + ":" + authenticatedUserId);
        const roomId = await sha256Base64Url("frahoosh-board-v1:" + schoolId + ":" + tehranSessionDate() + ":" + scheduleEntryId + ":" + onlineClassId);
        const displayName = String(authorization.profile?.display_name || authorization.profile?.username || role)
          .replace(/[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e]/g, "")
          .replace(/\s+/g, " ").trim().slice(0, 80) || role;
        const claims = {
          userId: stableUserId,
          displayName,
          role,
          roomId,
          tokenId: crypto.randomUUID(),
          tokenExpiresAt: Date.now() + TICKET_TTL_MS,
        };
        const room = env.BOARD_ROOMS.getByName(roomId);
        const internalRequest = new Request("https://board-room.internal/ticket", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(claims),
        });
        const ticketResponse = await room.fetch(internalRequest);
        const ticketPayload = await ticketResponse.json().catch(() => ({}));
        return jsonResponse({
          ...ticketPayload,
          profile: { display_name: displayName, role },
          room: authorization.room,
          role,
        }, ticketResponse.status, headers);
      } catch (error) {
        return jsonResponse({
          error: error instanceof Error ? error.message : "صدور مجوز تخته انجام نشد.",
        }, 503, headers);
      }
    }

    const wsMatch = url.pathname.match(/^\/api\/rooms\/([A-Za-z0-9_-]{20,128})\/ws$/);
    if (wsMatch && request.method === "GET") {
      if (!isAllowedOrigin(origin, env)) return new Response("Origin not allowed", { status: 403 });
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
        return new Response("Expected WebSocket upgrade", { status: 426 });
      }
      const room = env.BOARD_ROOMS.getByName(wsMatch[1]);
      return room.fetch(request);
    }

    return jsonResponse({ error: "Not found" }, 404);
  },
};
