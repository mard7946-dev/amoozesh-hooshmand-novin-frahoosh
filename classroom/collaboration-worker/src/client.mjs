export class BoardCollaborationClient {
  constructor({
    endpoint,
    onMessage = () => {},
    onStatus = () => {},
    requestTimeoutMs = 10_000,
    connectTimeoutMs = 15_000,
    reconnectBaseDelayMs = 1_000,
    maxReconnectAttempts = 12,
    maxQueuedMessages = 100,
    ackTimeoutMs = 12_000,
    initialRetryDelayMs = 500,
    maxInitialConnectAttempts = 3,
    connectionStabilityMs = 30_000,
  }) {
    this.endpoint = String(endpoint || "").replace(/\/+$/, "");
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.requestTimeoutMs = requestTimeoutMs;
    this.connectTimeoutMs = connectTimeoutMs;
    this.reconnectBaseDelayMs = reconnectBaseDelayMs;
    this.maxReconnectAttempts = maxReconnectAttempts;
    this.maxQueuedMessages = maxQueuedMessages;
    this.ackTimeoutMs = ackTimeoutMs;
    this.initialRetryDelayMs = initialRetryDelayMs;
    this.maxInitialConnectAttempts = maxInitialConnectAttempts;
    this.connectionStabilityMs = connectionStabilityMs;
    this.socket = null;
    this.roomId = null;
    this.closedByUser = false;
    this.connecting = false;
    this.hasConnected = false;
    this.connectOptions = null;
    this.heartbeatTimer = null;
    this.reconnectTimer = null;
    this.stabilityTimer = null;
    this.reconnectAttempt = 0;
    this.outboundQueue = [];
    this.pendingOps = new Map();
    this.lastBoardRevision = -1;
    this.boardSnapshotRequestPending = false;
  }

  async connect(options = {}) {
    if (!this.endpoint) throw new Error("نشانی سرویس تختهٔ مشترک تنظیم نشده است.");
    this.connectOptions = { ...options };
    let lastError;
    for (let attempt = 0; attempt < this.maxInitialConnectAttempts; attempt += 1) {
      if (this.closedByUser) throw new Error("اتصال تخته به درخواست کاربر متوقف شد.");
      try {
        return await this.connectOnce(options);
      } catch (error) {
        lastError = error;
        if (this.closedByUser || attempt + 1 >= this.maxInitialConnectAttempts) throw error;
        const delay = this.initialRetryDelayMs * (attempt + 1);
        this.onStatus("اتصال اولیهٔ تخته برقرار نشد؛ تلاش مجدد انجام می‌شود...");
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
    throw lastError || new Error("اتصال تخته برقرار نشد.");
  }

  async connectOnce(options = {}) {
    if (!this.endpoint) throw new Error("نشانی سرویس تختهٔ مشترک تنظیم نشده است.");
    if (this.connecting || (this.socket && this.socket.readyState < WebSocket.CLOSING)) {
      throw new Error("اتصال تختهٔ مشترک از قبل برقرار است یا در حال برقراری است.");
    }
    this.connectOptions = { ...options };
    const {
      accessToken,
      roomId: onlineClassId,
      scheduleEntryId,
      activeRole = "",
      meetingId = "",
      joinCode = "",
      guestToken = "",
      guestName = "",
      guestSessionId = "",
    } = options;
    const guest = Boolean(guestToken);
    const adHoc = Boolean(meetingId && joinCode && !guest);
    if (guest) {
      if (!/^[A-Za-z0-9_-]{43}$/.test(String(guestToken))
        || !/^[0-9a-f-]{36}$/i.test(String(meetingId))
        || !/^[A-Za-z0-9_-]{20,80}$/.test(String(guestSessionId))
        || String(guestName).trim().length < 3
        || String(guestName).trim().split(/\s+/).length < 2) {
        throw new Error("اطلاعات دعوت مهمان برای اتصال تخته معتبر نیست.");
      }
    } else {
      if (!accessToken || typeof accessToken !== "string") throw new Error("نشست معتبر فراهوش موجود نیست.");
      if (adHoc ? !/^[0-9a-f-]{36}$/i.test(String(meetingId)) || String(joinCode).length < 6
        : !Number.isSafeInteger(Number(onlineClassId)) || Number(onlineClassId) < 1
          || !Number.isSafeInteger(Number(scheduleEntryId)) || Number(scheduleEntryId) < 1) {
        throw new Error("شناسهٔ جلسه یا کلاس و زنگ برنامهٔ هفتگی معتبر نیست.");
      }
    }

    this.connecting = true;
    this.closedByUser = false;
    this.onStatus("در حال دریافت مجوز اتصال امن...");
    let ticketPayload;
    const controller = new AbortController();
    const requestTimer = setTimeout(() => controller.abort(), this.requestTimeoutMs);
    try {
      const ticketResponse = await fetch(this.endpoint + "/api/tickets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(!guest ? { Authorization: "Bearer " + accessToken } : {}),
        },
        body: JSON.stringify(guest
          ? { guest_token: String(guestToken), guest_name: String(guestName).trim(), guest_session_id: String(guestSessionId), meeting_id: String(meetingId) }
          : adHoc
            ? { meeting_id: String(meetingId), join_code: String(joinCode), ...(activeRole ? { active_role: activeRole } : {}) }
            : { room_id: Number(onlineClassId), schedule_entry_id: Number(scheduleEntryId), ...(activeRole ? { active_role: activeRole } : {}) }),
        cache: "no-store",
        signal: controller.signal,
      });
      ticketPayload = await ticketResponse.json().catch(() => ({}));
      if (!ticketResponse.ok) throw new Error(ticketPayload.error || "صدور بلیت اتصال ناموفق بود.");
      if (typeof ticketPayload.ticket !== "string" || !ticketPayload.ticket
        || typeof ticketPayload.roomId !== "string" || !ticketPayload.roomId) {
        throw new Error("پاسخ سرویس برای اتصال تخته ناقص است.");
      }
    } catch (error) {
      this.connecting = false;
      if (error?.name === "AbortError") throw new Error("مهلت دریافت مجوز اتصال تخته به پایان رسید؛ دوباره تلاش کنید.");
      if (error instanceof TypeError) throw new Error("ارتباط با سرویس تخته برقرار نشد؛ اتصال اینترنت و نشانی سرویس را بررسی کنید.");
      throw error;
    } finally {
      clearTimeout(requestTimer);
    }

    if (this.closedByUser) {
      this.connecting = false;
      throw new Error("اتصال تخته به درخواست کاربر متوقف شد.");
    }
    this.roomId = ticketPayload.roomId;
    const wsUrl = new URL(this.endpoint + "/api/rooms/" + encodeURIComponent(this.roomId) + "/ws");
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
    wsUrl.searchParams.set("ticket", ticketPayload.ticket);

    this.onStatus("در حال اتصال به اتاق امن تخته...");
    try {
      await new Promise((resolve, reject) => {
        const socket = new WebSocket(wsUrl, ["frahoosh-board-v1"]);
        this.socket = socket;
        let settled = false;
        const finish = (error) => {
          if (settled) return;
          settled = true;
          clearTimeout(connectTimer);
          if (error) {
            if (this.socket === socket) this.socket = null;
            try { socket.close(); } catch {}
            reject(error);
          } else {
            this.hasConnected = true;
            if (this.stabilityTimer) clearTimeout(this.stabilityTimer);
            this.stabilityTimer = setTimeout(() => {
              this.stabilityTimer = null;
              this.reconnectAttempt = 0;
            }, this.connectionStabilityMs);
            this.onStatus("اتصال تختهٔ مشترک برقرار شد.");
            this.send({ type: "board.state.request" });
            resolve();
          }
        };
        const connectTimer = setTimeout(
          () => finish(new Error("مهلت اتصال WebSocket به پایان رسید؛ شبکه یا سرویس تخته پاسخ نمی‌دهد.")),
          this.connectTimeoutMs,
        );

        socket.addEventListener("open", () => finish(), { once: true });
        socket.addEventListener("message", (event) => this.handleSocketMessage(event));
        socket.addEventListener("close", (event) => {
          if (this.socket === socket) this.socket = null;
          if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
          if (this.stabilityTimer) clearTimeout(this.stabilityTimer);
          this.stabilityTimer = null;
          this.onStatus("اتصال تخته قطع شد (" + event.code + ").");
          if (!settled) finish(new Error("اتصال WebSocket برقرار نشد."));
          if (this.hasConnected && !this.closedByUser && !this.connecting) this.scheduleReconnect();
        });
        socket.addEventListener("error", () => {
          if (!settled) finish(new Error("خطای اتصال به سرویس تخته."));
        });
      });
    } finally {
      this.connecting = false;
    }
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => this.send({ type: "ping" }), 25_000);
    return { roomId: this.roomId, room: ticketPayload.room, profile: ticketPayload.profile, role: ticketPayload.role };
  }

  handleSocketMessage(event) {
    let data;
    try { data = JSON.parse(event.data); } catch { return; }
    if (data.type === "board.snapshot") {
      if (Number.isSafeInteger(data.revision)) {
        this.lastBoardRevision = Math.max(this.lastBoardRevision, data.revision);
      }
      this.boardSnapshotRequestPending = false;
    } else if (["board.item.add", "board.page.add", "board.page.clear"].includes(data.type)
      && Number.isSafeInteger(data.revision)) {
      this.lastBoardRevision = Math.max(this.lastBoardRevision, data.revision);
    }
    if ((data.type === "ack" || data.type === "error") && data.opId) {
      const pending = this.pendingOps.get(data.opId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pendingOps.delete(data.opId);
      }
    }
    // A retried operation may be accepted after the reconnect snapshot was sent.
    // Since the server excludes the originating socket from mutation broadcasts,
    // an ACK with a newer revision must trigger an authoritative state refresh.
    if (data.type === "ack" && Number.isSafeInteger(data.revision)
      && data.revision > this.lastBoardRevision && !this.boardSnapshotRequestPending) {
      this.boardSnapshotRequestPending = true;
      this.send({ type: "board.state.request" });
    }
    this.onMessage(data);
    if (data.type === "board.snapshot") {
      const hadQueuedOperations = this.outboundQueue.length > 0;
      // Pending operations were sent before the disconnect; replay them before
      // operations created while offline so server state preserves user order.
      this.retryPendingOps();
      this.flushQueue();
      // The server excludes the originating socket from mutation broadcasts.
      // After replaying offline operations, request one more authoritative
      // snapshot so the sender also renders the accepted queued changes.
      if (hadQueuedOperations && this.outboundQueue.length === 0) {
        this.send({ type: "board.state.request" });
      }
    }
  }

  armAckTimer(message) {
    if (!message.opId) return;
    const previous = this.pendingOps.get(message.opId);
    if (previous?.timer) clearTimeout(previous.timer);
    const pending = { message, timer: null };
    pending.timer = setTimeout(() => {
      if (this.pendingOps.get(message.opId) !== pending) return;
      pending.timer = null;
      this.onStatus("تأیید ذخیرهٔ یکی از عملیات تخته دریافت نشد؛ پس از همگام‌سازی دوباره ارسال می‌شود.");
      this.send({ type: "board.state.request" });
    }, this.ackTimeoutMs);
    this.pendingOps.set(message.opId, pending);
  }

  retryPendingOps() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    for (const pending of [...this.pendingOps.values()]) {
      if (pending?.message?.opId) this.transmit(pending.message);
    }
  }

  transmit(message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    try {
      this.socket.send(JSON.stringify(message));
      this.armAckTimer(message);
      return true;
    } catch {
      return false;
    }
  }

  flushQueue() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    while (this.outboundQueue.length) {
      const message = this.outboundQueue[0];
      if (!this.transmit(message)) break;
      this.outboundQueue.shift();
    }
  }

  scheduleReconnect() {
    if (this.reconnectTimer || this.closedByUser || this.reconnectAttempt >= this.maxReconnectAttempts || !this.connectOptions) return;
    const delay = Math.min(15_000, this.reconnectBaseDelayMs * (2 ** this.reconnectAttempt));
    this.reconnectAttempt += 1;
    this.onStatus("ارتباط تخته قطع شده؛ تلاش مجدد در " + Math.ceil(delay / 1000) + " ثانیه...");
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.closedByUser || this.connecting) return;
      try {
        await this.connect(this.connectOptions);
      } catch (error) {
        this.onStatus(error?.message || "اتصال مجدد تخته ناموفق بود.");
        this.scheduleReconnect();
      }
    }, delay);
  }

  send(message) {
    if (!message || typeof message !== "object" || Array.isArray(message)) return false;
    if (this.socket && this.socket.readyState === WebSocket.OPEN && this.transmit(message)) return true;
    if (message.opId) {
      if (this.outboundQueue.some(queued => queued.opId === message.opId)) return true;
      if (this.outboundQueue.length < this.maxQueuedMessages) {
        this.outboundQueue.push({ ...message });
        this.onStatus("پیام در صف همگام‌سازی تخته قرار گرفت.");
        return true;
      }
    }
    return false;
  }

  close() {
    this.closedByUser = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = null;
    if (this.stabilityTimer) clearTimeout(this.stabilityTimer);
    this.stabilityTimer = null;
    for (const pending of this.pendingOps.values()) clearTimeout(pending.timer);
    this.pendingOps.clear();
    this.outboundQueue = [];
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) {
      this.socket.close(1000, "User left classroom");
    }
    this.socket = null;
  }
}
