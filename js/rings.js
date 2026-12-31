// Bird Strike concept: deals a fresh set of rings for every match.
// Same seed, same rings: in co-op every device works the seed out from the room code and the flight
// number, so nothing extra has to be sent. A layout is only used if each ring, and the straight line
// from one ring to the next, stays clear of the obstacles, the bridge towers and the hills.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---------------------------------------------------------------- dials
  // At most 23 rings in all: co-op sends them as bits in one number.
  var SEA = { n: 8, from: -350, to: -2590, side: 190, low: 72, high: 145 };      // take-off to the bridge
  var VALLEY = { n: 6, from: -3340, to: -5060, side: 45, low: 88, high: 135 };   // bridge to the airport; side is from the valley's middle
  var JITTER = 60;               // how far (m) a ring may slide along the course
  var SWING = 0.36, BEND = 0.36, CLIMB = 0.13;   // steepest sideways slope, change of slope and climb between rings
  var RIM = 14, LANE = 27;       // room (m) round a ring's rim, and round the line between rings

  function valley(z) { return z > -3400 || z < -5200 ? 0 : 160 * Math.sin(((z + 3400) / 1800) * 2 * Math.PI); }
  function rng(seed) {           // mulberry32: whole-number maths, so it is identical on every device
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function room(x, y, z) {
    var W = BS.World, O = BS.Obstacles, B = W.bridge, r = O && O.room ? O.room(x, y, z) : 200;
    if (Math.abs(z - B.z) < 40) r = Math.min(r, Math.abs(Math.abs(x) - B.towerX) - B.towerHalf);
    return Math.min(r, y - Math.max(W.heightAt(x, z), 0));
  }
  function ringClear(x, y, z, r) {
    for (var i = 0; i < 12; i++) {
      var a = i / 12 * 2 * Math.PI;
      if (room(x + Math.cos(a) * r, y + Math.sin(a) * r, z) < RIM) return false;
    }
    return true;
  }
  function lineClear(a, b) {
    var len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    for (var t = 0; ;) {
      var u = t / len, r = room(a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u);
      if (r < LANE) return false;
      if (t >= len) break;
      t = Math.min(len, t + Math.max(10, Math.min(40, r - LANE)));   // plenty of room: take a longer step
    }
    return true;
  }

  // One half of the course, starting from the point p. end: a point the last ring must lead on to.
  // Stuck on a ring? Take back a few and try again from there, now and then the whole lot.
  var tries = 0;
  function half(L, p, end, rnd, R) {
    var out = [], gap = (L.to - L.from) / (L.n - 1), wind = L === VALLEY ? 2 : 1, k, q, a, b, d, m, i, ok;   // the valley itself winds
    var lean = wind > 1 ? 0 : rnd() < 0.5 ? -0.4 : 0.4;    // over the sea, swing out left or right: an even toss, or the easier right side always wins
    for (var stuck = 0; stuck < 5000; stuck++) {
      while (out.length < L.n) {
        i = out.length; a = i ? out[i - 1] : p; b = i > 1 ? out[i - 2] : i ? p : null; ok = false;
        for (k = 0; k < 20 && !ok; k++) {
          var z = L.from + gap * i + (rnd() * 2 - 1) * JITTER;
          q = [Math.round((wind > 1 ? valley(z) : 0) + (rnd() * 2 - 1 + (i > 0 && i < 5 ? lean : 0)) * L.side / (i > 0 && i < 5 ? 1 + Math.abs(lean) : 1)), Math.round(L.low + rnd() * (L.high - L.low)), Math.round(z)];
          d = a[2] - q[2]; m = (q[0] - a[0]) / d;
          if (Math.abs(m) > SWING * wind || Math.abs(q[1] - a[1]) / d > CLIMB) continue;
          if (b && Math.abs(m - (a[0] - b[0]) / (b[2] - a[2])) > BEND * wind) continue;
          if (end && i === L.n - 1 && (Math.abs(q[0] - end[0]) / (q[2] - end[2]) > 0.25 || Math.abs(q[1] - end[1]) / (q[2] - end[2]) > 0.2 || !lineClear(q, end))) continue;
          ok = lineClear(a, q) && ringClear(q[0], q[1], q[2], R);
        }
        if (!ok) break;
        out.push(q);
      }
      if (out.length === L.n) { tries = Math.max(tries, stuck + 1); return out; }
      out.length = Math.max(0, out.length - 2 - stuck % 7);
    }
    return null;
  }
  function layout(seed) {
    var rnd = rng(seed), R = BS.World.ringR, under = [0, 40, BS.World.bridge.z], a, b;
    tries = 0;
    a = half(SEA, [0, 60, 150], under, rnd, R); b = a && half(VALLEY, under, null, rnd, R);
    return b && a.concat(b);     // null: the rings stay where they are
  }

  BS.Rings = {
    count: SEA.n + VALLEY.n,
    layout: layout,
    get tries() { return tries; },
    deal: function (seed) { var L = layout(seed); if (L) BS.World.placeRings(L); return !!L; }
  };
})();
