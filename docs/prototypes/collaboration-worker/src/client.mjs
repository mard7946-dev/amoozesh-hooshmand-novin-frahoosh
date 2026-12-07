export class BoardCollaborationClient {
  constructor({ endpoint, onMessage = () => {}, onStatus = () => {} }) {
    this.endpoint = String(endpoint || "").replace(/\/+$/, "");
    this.onMessage = onMessage;
    this.onStatus = onStatus;
    this.socket = null;
    this.roomId = null;
    this.closedByUser = false;
  }

  async connect(roomToken) {
    if (!this.endpoint) throw new Error("نشانی سرویس تختهٔ مشترک تنظیم نشده است.");
    if (!roomToken || typeof roomToken !== "string") throw new Error("مجوز کوتاه‌عمر کلاس موجود نیست.");

    this.onStatus("در حال دریافت مجوز اتصال امن...");
    const ticketResponse = await fetch(this.endpoint + "/api/tickets", {
      method: "POST",
      headers: { Authorization: "Bearer " + roomToken },
      cache: "no-store",
    });
    const ticketPayload = await ticketResponse.json().catch(() => ({}));
    if (!ticketResponse.ok) throw new Error(ticketPayload.error || "صدور بلیت اتصال ناموفق بود.");

    this.roomId = ticketPayload.roomId;
    const wsUrl = new URL(this.endpoint + "/api/rooms/" + encodeURIComponent(this.roomId) + "/ws");
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
    wsUrl.searchParams.set("ticket", ticketPayload.ticket);

    this.onStatus("در حال اتصال به اتاق امن تخته...");
    await new Promise((resolve, reject) => {
      const socket = new WebSocket(wsUrl, ["frahoosh-board-v1"]);
      this.socket = socket;
      let settled = false;
      socket.addEventListener("open", () => {
        settled = true;
        this.onStatus("اتصال تختهٔ مشترک برقرار شد.");
        this.send({ type: "board.state.request" });
        resolve();
      }, { once: true });
      socket.addEventListener("message", (event) => {
        let data;
        try { data = JSON.parse(event.data); } catch { return; }
        if (data.type === "error") this.onStatus(data.message || data.code || "خطای تختهٔ مشترک");
        this.onMessage(data);
      });
      socket.addEventListener("close", (event) => {
        this.onStatus("اتصال تخته قطع شد (" + event.code + ").");
        if (!settled) reject(new Error("اتصال WebSocket برقرار نشد."));
      });
      socket.addEventListener("error", () => {
        if (!settled) reject(new Error("خطای اتصال به سرویس تخته."));
      });
    });
    return { roomId: this.roomId };
  }

  send(message) {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  close() {
    this.closedByUser = true;
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close(1000, "User left classroom");
    this.socket = null;
  }
}
