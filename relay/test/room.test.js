import test from "node:test";
import assert from "node:assert/strict";
import { Room, NO_ROOM, FULL, TAKEN, HOST_GONE, REPLACED } from "../src/room.js";
function setup() {
  const all = [], log = {};
  const ctx = { sockets: () => all, accept: (w) => all.push(w), setKey: (k) => { log.key = k; }, setAlarm: (a) => { log.alarm = a; } };
  const ws = () => ({ got: [], code: 0, tag: null, send(t) { if (this.code) throw new Error("closed"); this.got.push(t); }, close(c) { this.code = c; }, serializeAttachment(t) { this.tag = t; }, deserializeAttachment() { return this.tag; } });
  return { room: new Room(ctx), ws, log };
}
const K = "a".repeat(20), K2 = "b".repeat(20);
test("messages go both ways and only to the right guest", () => {
  const { room, ws } = setup(), h = ws(), a = ws(), b = ws();
  room.host(h, K); room.guest(a); room.guest(b);
  room.message(a, "hi\nthere"); room.message(h, "d2\nyo\nyo");
  assert.deepEqual(h.got, ["r", "o1", "o2", "d1\nhi\nthere"]);
  assert.deepEqual(a.got, ["h1"]); assert.deepEqual(b.got, ["h1", "=yo\nyo"]);
});
test("no room, full, and a code in use", () => {
  const { room, ws } = setup(), early = ws(); room.guest(early); assert.equal(early.code, NO_ROOM);
  room.host(ws(), K); const g = [ws(), ws(), ws(), ws()]; g.forEach((w) => room.guest(w));
  assert.deepEqual(g.map((w) => w.code), [0, 0, 0, FULL]);
  const thief = ws(); room.host(thief, K2); assert.equal(thief.code, TAKEN);
  room.closed(g[0]); const again = ws(); room.guest(again); assert.equal(again.tag, "1");
});
test("the host drops out and comes back to the same guests", () => {
  const { room, ws, log } = setup(), h = ws(), a = ws(), h2 = ws();
  room.host(h, K); room.guest(a); room.closed(h);
  assert.equal(a.code, 0); assert.ok(log.alarm > 0);
  const late = ws(); room.guest(late); assert.deepEqual(late.got, ["h0"]);
  room.host(h2, K); assert.deepEqual(h2.got, ["r", "o1", "o2"]); assert.deepEqual(a.got, ["h1", "h0", "h1"]); assert.equal(log.alarm, null);
  const h3 = ws(); room.host(h3, K); assert.equal(h2.code, REPLACED); room.closed(h2);
  room.message(a, "x"); assert.equal(h3.got.at(-1), "d1\nx");
});
test("the room ends when the host leaves or never returns", () => {
  const { room, ws, log } = setup(), h = ws(), a = ws();
  room.host(h, K); room.guest(a); room.expire(); assert.equal(a.code, 0);
  room.message(h, "x"); assert.equal(a.code, HOST_GONE); assert.equal(log.key, null);
  const b = ws(); room.host(ws(), K2); room.guest(b); room.closed(room.find("h")); room.expire(); assert.equal(b.code, HOST_GONE);
});
