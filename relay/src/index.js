// Bird Strike relay: GET /room/<CODE>?host=<key> opens a room (or takes it back), GET /room/<CODE> joins it.
import { Room, validCode, validKey } from "./room.js";

export class RoomObject {
  constructor(state) {
    this.state = state;
    state.blockConcurrencyWhile(async () => {
      this.room = new Room({
        sockets: () => state.getWebSockets(),
        accept: (ws) => state.acceptWebSocket(ws),
        setKey: (k) => (k ? state.storage.put("key", k) : state.storage.delete("key")),
        setAlarm: (ms) => (ms ? state.storage.setAlarm(Date.now() + ms) : state.storage.deleteAlarm()),
      }, await state.storage.get("key"));
    });
  }
  async fetch(req) {
    const key = new URL(req.url).searchParams.get("host");
    const [client, server] = Object.values(new WebSocketPair());
    if (key) this.room.host(server, key); else this.room.guest(server);
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, data) { this.room.message(ws, data); }
  webSocketClose(ws, code) { this.room.closed(ws); try { ws.close(code === 1000 || code >= 3000 ? code : 1000); } catch {} }
  webSocketError(ws) { this.room.closed(ws); }
  alarm() { this.room.expire(); }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url), path = url.pathname.split("/").filter(Boolean), key = url.searchParams.get("host");
    if (req.headers.get("Upgrade") !== "websocket") return new Response("Bird Strike relay is running", { status: 200 });
    if (!env.ORIGINS.split(/[\s,]+/).includes(req.headers.get("Origin"))) return new Response("not allowed", { status: 403 });
    if (path[0] !== "room" || path.length !== 2 || !validCode(path[1]) || (key !== null && !validKey(key))) return new Response("not found", { status: 404 });
    return env.ROOMS.get(env.ROOMS.idFromName(path[1])).fetch(req);
  },
};
