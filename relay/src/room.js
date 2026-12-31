// One co-op room: a host socket and up to MAX_GUESTS guest sockets. Messages are text and are never read here.
//   relay -> host   "r" ready   "o<g>" guest g is here   "d<g>\n<text>" from guest g   "c<g>" guest g left
//   host -> relay   "d<g>\n<text>" for guest g   "c<g>" send guest g away   "x" the room is over
//   relay -> guest  "=<text>" from the host   "h1" the host is (back) here   "h0" the host dropped out, wait
//   guest -> relay  <text>
// The host proves itself with a key it made up, so after its phone sleeps it gets the same room back.
export const MAX_GUESTS = 3, MAX_TEXT = 40000, KEEP_MS = 10 * 60 * 1000;
export const NO_ROOM = 4404, FULL = 4403, TAKEN = 4409, HOST_GONE = 4410, REPLACED = 4000, SENT_AWAY = 4001;

export function validCode(c) { return typeof c === "string" && /^[A-HJ-NP-Z2-9]{4}$/.test(c); }
export function validKey(k) { return typeof k === "string" && /^[a-z0-9]{12,64}$/.test(k); }

// ctx: {sockets(), accept(ws), setKey(key|null), setAlarm(ms|null)}; key: the stored host key, or null for no room.
export class Room {
  constructor(ctx, key) { this.ctx = ctx; this.key = key || null; }
  tag(ws) { return ws.deserializeAttachment(); }
  // Sockets being closed can still be listed, so those carry the tag "".
  find(tag) { return this.ctx.sockets().find((w) => this.tag(w) === tag) || null; }
  guests() { return this.ctx.sockets().filter((w) => /^\d$/.test(this.tag(w) || "")); }
  send(ws, text) { try { ws.send(text); } catch {} }
  shut(ws, code, why) { ws.serializeAttachment(""); try { ws.close(code, why); } catch {} }

  host(ws, key) {
    this.ctx.accept(ws);
    if (this.key && this.key !== key) return this.shut(ws, TAKEN, "That code is in use");
    const old = this.find("h");
    if (old) this.shut(old, REPLACED, "Back on another connection");
    this.key = key; this.ctx.setKey(key); this.ctx.setAlarm(null);
    ws.serializeAttachment("h");
    this.send(ws, "r");
    for (const g of this.guests()) { this.send(ws, "o" + this.tag(g)); this.send(g, "h1"); }
  }

  guest(ws) {
    this.ctx.accept(ws);
    if (!this.key) return this.shut(ws, NO_ROOM, "No room with that code");
    const used = this.guests().map((g) => this.tag(g));
    if (used.length >= MAX_GUESTS) return this.shut(ws, FULL, "Room full");
    let n = 1; while (used.includes(String(n))) n++;
    ws.serializeAttachment(String(n));
    const host = this.find("h");
    if (host) { this.send(host, "o" + n); this.send(ws, "h1"); } else this.send(ws, "h0");
  }

  message(ws, data) {
    const tag = this.tag(ws);
    if (!tag || typeof data !== "string" || data.length > MAX_TEXT) return;
    if (tag !== "h") { const host = this.find("h"); if (host) this.send(host, "d" + tag + "\n" + data); return; }
    if (data === "x") return this.end();
    const g = this.find(data[1]);
    if (!g || g === ws) return;
    if (data[0] === "d" && data[2] === "\n") this.send(g, "=" + data.slice(3));
    else if (data[0] === "c") this.shut(g, SENT_AWAY, "");
  }

  closed(ws) {
    const tag = this.tag(ws);
    if (!tag) return;
    ws.serializeAttachment("");
    if (tag !== "h") { const host = this.find("h"); if (host) this.send(host, "c" + tag); return; }
    for (const g of this.guests()) this.send(g, "h0");
    this.ctx.setAlarm(KEEP_MS);
  }

  // The alarm: the host never came back.
  expire() { if (!this.find("h")) this.end(); }

  end() {
    this.key = null; this.ctx.setKey(null); this.ctx.setAlarm(null);
    for (const w of this.ctx.sockets()) if (this.tag(w)) this.shut(w, HOST_GONE, "The host left");
  }
}
