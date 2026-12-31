// Bird Strike concept: obstacles along the course. Sea stacks, rock arches, tethered balloons, wind
// turbines, a tall ship, a crane, radio masts, power lines and a cable car.
// They flank the ring line rather than block it: the line from ring to ring (js/rings.js deals rings that keep clear), the bridge, the
// valley centreline and both runway approaches stay open, and cutting a corner or running wide is
// what gets you in trouble. Collision is capsules only; every mesh is decoration built to match.
window.BS = window.BS || {};
(function () {
  'use strict';

  // ---------------------------------------------------------------- dials
  var NEAR = 10;                 // gap (m) between the plane and an obstacle that counts as a close shave
  var WING = 0.82, NOSE = 0.72;  // how much of the wing and fuselage can touch (tips and nose are forgiven)
  var STEP = 1.2;                // longest move (m) between collision samples
  var TWO_PI = Math.PI * 2;

  // Sea stacks: x, z, radius at the waterline, height
  var STACKS = [
    [-48, -560, 23, 150], [152, -625, 24, 138],                             // gate between rings 1 and 2
    [28, -835, 20, 92], [232, -840, 26, 160],                               // either side of ring 2
    [-255, -700, 25, 112], [330, -1010, 28, 125], [-345, -1480, 27, 142],   // out wide, on the way to the clouds
    [262, -2330, 26, 132], [-300, -2560, 26, 120],
    [-158, -2650, 19, 74], [172, -2700, 20, 88]                             // funnel in front of the bridge
  ];
  // Rock arches: x, z, turn about y, inner half width, inner height, leg thickness
  var ARCHES = [
    [-155, -1530, -0.26, 78, 160, 25],                                      // a giant right over the ring line
    [238, -1250, 0.3, 36, 84, 15]                                           // a tight one off to the right, for show-offs
  ];
  var SMALL_ARCH_NEAR = 24;      // threading the tight arch always counts as a close shave
  // Tethered balloons: x, y (envelope centre), z, colours
  var BALLOONS = [
    [-42, 112, -930, 0xff5a3a, 0xfff3d6], [-100, 84, -1085, 0x2f8fe8, 0xffd23a], [232, 104, -1015, 0x8a4fd8, 0xffb13a]
  ];
  // Wind turbines: x, z, hub height above the base, blade length, starting angle
  var TURBINES = [
    [-40, -1790, 94, 38, 0], [-205, -2095, 94, 38, 0.7], [66, -1935, 94, 38, 1.4], [-82, -2110, 94, 38, 0.3], [186, -2050, 94, 38, 1.1],
    [-25, -3950, 84, 34, 0.5], [-222, -4185, 84, 34, 1.6]                   // two in the valley
  ];
  var TURBINE_YAW = -0.3, SPIN = 0.85;   // rotors face the oncoming plane; rad/s
  var SHIP = [122, -70, 0.2];            // tall ship under the climb-out: x, z, heading
  var CRANE = [-108, -2340, 112, 66];    // crane barge: x, z, jib height, jib length (reaches towards the line)
  // Radio masts: x, z, height above the ground
  var MASTS = [[104, -3390, 128], [-158, -3485, 120], [20, -4960, 125]];
  var LINE = { z: -3640, turn: 0.36, half: 105, pylon: 44, sag: 11, side: 118, sidePylon: 40 };   // power line, low enough to fly over
  var CABLE = { z: -4560, d0: -96, d1: -330, tower: 122, sag: 7, period: 46 };                    // cable car over the left half of the valley

  var COL = {
    rockA: 0xb98f63, rockB: 0xd3b07c, rockC: 0xa27a58, grass: 0x72c04c, grassHi: 0x9bd65c, foam: 0xf4fbff,
    white: 0xf4f5f1, red: 0xe8392a, orange: 0xff7a1a, steel: 0x7d858f, dark: 0x3a3f48, yellow: 0xf7b916,
    wood: 0x7a4a2c, sail: 0xfbf3df, hull: 0x2b2f3a, concrete: 0xcfcabd
  };

  // ---------------------------------------------------------------- state
  var list = [];                 // obstacles: { kind, x, y, z, r, ... }
  var lastT = 0, offset = 0;     // the clock is the t given to update() plus an offset the network may set
  var rotors = null, envelopes = null, tethers = null, cars = null, lampMat = null;
  var result = { hit: false, near: false, why: '' }, plane = { half: 7, len: 7, body: 1.4 };

  function heightAt(x, z) { return BS.World ? BS.World.heightAt(x, z) : -8; }
  function valley(z) { return 160 * Math.sin(((z + 3400) / 1800) * TWO_PI); }

  // ---------------------------------------------------------------- obstacle records
  function obstacle(kind, why) {
    var o = { kind: kind, why: 'You flew into ' + why + '.', x: 0, y: 0, z: 0, r: 0, near: NEAR, parts: [], min: 1e9, done: false };
    list.push(o);
    return o;
  }
  // A capsule from a to b whose radius runs from ra to rb.
  function cap(o, ax, ay, az, ra, bx, by, bz, rb) {
    var c = { ax: ax, ay: ay, az: az, ra: ra, bx: bx, by: by, bz: bz, rb: rb === undefined ? ra : rb };
    o.parts.push(c);
    return c;
  }
  // Bounding sphere round the parts, with room for whatever movement the obstacle makes.
  function bound(o, slack) {
    var i, p, x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9, r = 0;
    for (i = 0; i < o.parts.length; i++) {
      p = o.parts[i];
      x0 = Math.min(x0, p.ax, p.bx); x1 = Math.max(x1, p.ax, p.bx);
      y0 = Math.min(y0, p.ay, p.by); y1 = Math.max(y1, p.ay, p.by);
      z0 = Math.min(z0, p.az, p.bz); z1 = Math.max(z1, p.az, p.bz);
    }
    o.x = (x0 + x1) / 2; o.y = (y0 + y1) / 2; o.z = (z0 + z1) / 2;
    for (i = 0; i < o.parts.length; i++) {
      p = o.parts[i];
      r = Math.max(r, Math.hypot(p.ax - o.x, p.ay - o.y, p.az - o.z) + p.ra, Math.hypot(p.bx - o.x, p.by - o.y, p.bz - o.z) + p.rb);
    }
    o.r = r + (slack || 0);
  }

  // ---------------------------------------------------------------- mesh building (build time only)
  var solid = null, lamps = null, lit = null;             // lit batches are unlit materials: always bright
  var colA = null, colB = null;
  function Batch() { this.pos = []; this.col = []; }
  Batch.prototype.tri = function (a, b, c, hex, k) {
    colA.setHex(hex); k = k === undefined ? 1 : k;
    this.pos.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (var i = 0; i < 3; i++) this.col.push(colA.r * k, colA.g * k, colA.b * k);
  };
  Batch.prototype.quad = function (a, b, c, d, hex, k) { this.tri(a, b, c, hex, k); this.tri(a, c, d, hex, k); };
  Batch.prototype.geometry = function () {
    var g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.computeVertexNormals();
    return g;
  };
  // A straight prism with n sides from a (radius ra) to b (radius rb), ends closed.
  function rod(b, ax, ay, az, bx, by, bz, ra, rb, n, hex) {
    var dx = bx - ax, dy = by - ay, dz = bz - az, l = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
    dx /= l; dy /= l; dz /= l;
    var ux, uy, uz, m;                                    // u, v: across the rod
    if (Math.abs(dy) > 0.9) { ux = 1; uy = 0; uz = 0; } else { ux = 0; uy = 1; uz = 0; }
    m = ux * dx + uy * dy + uz * dz; ux -= m * dx; uy -= m * dy; uz -= m * dz;
    m = Math.sqrt(ux * ux + uy * uy + uz * uz); ux /= m; uy /= m; uz /= m;
    var vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux;
    var A = [], B = [], i, j;
    for (i = 0; i < n; i++) {
      var t = (i + 0.5) / n * TWO_PI, c = Math.cos(t), s = Math.sin(t);
      A.push([ax + (ux * c + vx * s) * ra, ay + (uy * c + vy * s) * ra, az + (uz * c + vz * s) * ra]);
      B.push([bx + (ux * c + vx * s) * rb, by + (uy * c + vy * s) * rb, bz + (uz * c + vz * s) * rb]);
    }
    for (i = 0; i < n; i++) {
      j = (i + 1) % n;
      b.quad(A[i], A[j], B[j], B[i], hex);
      if (i > 0 && i < n - 1) { b.tri(A[0], A[i + 1], A[i], hex); b.tri(B[0], B[i], B[i + 1], hex); }
    }
  }
  function ball(b, x, y, z, r, hex) {                     // an octahedron: reads as a ball from any distance
    var X = [x + r, y, z], x_ = [x - r, y, z], Y = [x, y + r, z], y_ = [x, y - r, z], Z = [x, y, z + r], z_ = [x, y, z - r];
    b.tri(X, Y, Z, hex); b.tri(Z, Y, x_, hex); b.tri(x_, Y, z_, hex); b.tri(z_, Y, X, hex);
    b.tri(Z, y_, X, hex); b.tri(x_, y_, Z, hex); b.tri(z_, y_, x_, hex); b.tri(X, y_, z_, hex);
  }
  function box(b, x, y, z, sx, sy, sz, hex) {             // axis-aligned
    var a = x - sx / 2, c = x + sx / 2, d = y - sy / 2, e = y + sy / 2, f = z - sz / 2, g = z + sz / 2;
    b.quad([a, d, g], [c, d, g], [c, e, g], [a, e, g], hex); b.quad([c, d, f], [a, d, f], [a, e, f], [c, e, f], hex);
    b.quad([c, d, g], [c, d, f], [c, e, f], [c, e, g], hex); b.quad([a, d, f], [a, d, g], [a, e, g], [a, e, f], hex);
    b.quad([a, e, g], [c, e, g], [c, e, f], [a, e, f], hex); b.quad([a, d, f], [c, d, f], [c, d, g], [a, d, g], hex);
  }
  function wob(a, b, c) { return Math.sin(a * 2.1 + b * 1.7 + c) * 0.6 + Math.sin(a * 4.3 - b * 2.9 + c * 2.3) * 0.4; }   // -1..1
  function foam(x, z, r, seed) {                          // a ragged white skirt where rock meets water
    var n = 14, P = [], Q = [], i, j;
    for (i = 0; i < n; i++) {
      var t = i / n * TWO_PI, o = r * (1.2 + 0.14 * wob(t, 1, seed));
      P.push([x + Math.cos(t) * r * 0.8, 0.7, z + Math.sin(t) * r * 0.8]); Q.push([x + Math.cos(t) * o, 0.5, z + Math.sin(t) * o]);
    }
    for (i = 0; i < n; i++) { j = (i + 1) % n; solid.quad(P[i], P[j], Q[j], Q[i], COL.foam); }
  }
  // Square lattice tower, red and white, with a collision cone the size of the steelwork.
  function lattice(o, x, y0, z, h, w0, w1, bands, c1, c2) {
    for (var i = 0; i < bands; i++) {
      var ya = y0 + h * i / bands, yb = y0 + h * (i + 1) / bands, a = w0 + (w1 - w0) * i / bands, b = w0 + (w1 - w0) * (i + 1) / bands, hex = (bands - i) % 2 ? c1 : c2;
      for (var k = 0; k < 4; k++) {
        var sx = k === 0 || k === 3 ? -1 : 1, sz = k < 2 ? -1 : 1, nx = k < 2 ? 1 : -1, nz = k === 1 || k === 2 ? 1 : -1;
        rod(solid, x + sx * a, ya, z + sz * a, x + sx * b, yb, z + sz * b, 0.75, 0.75, 4, hex);
        rod(solid, x + sx * a, ya, z + sz * a, x + nx * b, yb, z + nz * b, 0.42, 0.42, 3, hex);
      }
    }
    if (o) cap(o, x, y0, z, w0, x, y0 + h, z, w1);
  }

  // ---------------------------------------------------------------- the obstacles
  function buildStack(d, seed) {
    var o = obstacle('stack', 'a sea stack'), x = d[0], z = d[1], r = d[2], h = d[3];
    var N = 10, L = 7, rows = [], i, j, k, prof = [1.12, 0.94, 0.98, 0.8, 0.84, 0.7, 0.46];
    for (j = 0; j < L; j++) {
      var row = [], y = j === 0 ? -6 : h * Math.pow(j / (L - 1), 0.92), rr = r * prof[j], sum = 0;
      for (i = 0; i < N; i++) {
        var t = i / N * TWO_PI + j * 0.16, q = rr * (1 + 0.13 * wob(t, j, seed));
        row.push([x + Math.cos(t) * q, j === 0 ? y : y + (j === L - 1 ? 0 : 3 * wob(t, j + 9, seed)), z + Math.sin(t) * q]);
        sum += q;
      }
      row.mean = sum / N; row.y = y; rows.push(row);
    }
    for (j = 0; j < L - 1; j++) {
      for (i = 0; i < N; i++) {
        k = (i + 1) % N;
        var shade = 0.94 + 0.09 * wob(i, j, seed), hex = j === L - 2 ? COL.grass : (j % 3 === 0 ? COL.rockC : (j % 3 === 1 ? COL.rockB : COL.rockA));
        solid.quad(rows[j][i], rows[j + 1][i], rows[j + 1][k], rows[j][k], hex, shade);
      }
      // the top capsule stops short so that its rounded end finishes level with the grass
      var top = j === L - 2, r1 = rows[j + 1].mean * 0.92;
      cap(o, x, rows[j].y, z, rows[j].mean * 0.92, x, rows[j + 1].y - (top ? r1 : 0), z, r1);
    }
    for (i = 0; i < N; i++) solid.tri(rows[L - 1][(i + 1) % N], rows[L - 1][i], [x, h + 2, z], COL.grassHi);
    foam(x, z, r * 1.05, seed);
    bound(o);
  }

  function buildArch(d, small) {
    var o = obstacle('arch', 'a rock arch'), M = 20, N = 9, c = Math.cos(d[2]), s = Math.sin(d[2]);
    var A = d[3] + d[5] * 1.05, H = d[4] + d[5] * 0.75, rows = [], pts = [], i, j, k;
    if (small) o.near = SMALL_ARCH_NEAR;
    for (j = 0; j <= M; j++) {
      var a = j / M * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
      var u = A * (ca < 0 ? -1 : 1) * Math.pow(Math.abs(ca), 0.62), y = -8 + (H + 8) * Math.pow(Math.max(0, sa), 0.72);
      pts.push([u, y, d[5] * (1.05 - 0.36 * sa + 0.07 * wob(j, 2, d[0]))]);
    }
    for (j = 0; j <= M; j++) {
      var p = pts[j], q0 = pts[Math.max(0, j - 1)], q1 = pts[Math.min(M, j + 1)], tx = q1[0] - q0[0], ty = q1[1] - q0[1], tl = Math.hypot(tx, ty), row = [];
      var nx = -ty / tl, ny = tx / tl;                    // across the rock, in the plane of the arch
      for (i = 0; i < N; i++) {
        var t = i / N * TWO_PI, q = p[2] * (1 + 0.1 * wob(i * 1.3, j, d[1])), e = Math.cos(t) * q, w = Math.sin(t) * q * 0.9;
        var lx = p[0] + nx * e, ly = p[1] + ny * e;
        row.push([d[0] + lx * c + w * s, ly, d[1] - lx * s + w * c]);
      }
      rows.push(row);
      if (j > 0) {
        var b = pts[j - 1];
        cap(o, d[0] + b[0] * c, b[1], d[1] - b[0] * s, b[2] * 0.88, d[0] + p[0] * c, p[1], d[1] - p[0] * s, p[2] * 0.88);
      }
    }
    for (j = 0; j < M; j++) {
      for (i = 0; i < N; i++) {
        k = (i + 1) % N;
        var up = rows[j][i][1] + rows[j + 1][k][1] - pts[j][1] - pts[j + 1][1];
        var crown = up > d[5] * 0.75 && j > 4 && j < M - 5;
        solid.quad(rows[j][i], rows[j][k], rows[j + 1][k], rows[j + 1][i], crown ? COL.grass : (j % 3 === 0 ? COL.rockC : (j % 3 === 1 ? COL.rockB : COL.rockA)), 0.95 + 0.08 * wob(i, j, 3));
      }
    }
    foam(d[0] + A * c, d[1] - A * s, d[5] * 1.1, 1); foam(d[0] - A * c, d[1] + A * s, d[5] * 1.1, 2);
    bound(o);
  }

  function buildTurbine(d) {
    var o = obstacle('turbine', 'a wind turbine'), x = d[0], z = d[1], g = heightAt(x, z), base = Math.max(g, 0), hub = base + d[2];
    var sea = g < 0, sn = Math.sin(TURBINE_YAW), cs = Math.cos(TURBINE_YAW), i;
    rod(solid, x, g < 0 ? -8 : g - 2, z, x, base + 7, z, 5, 5, 8, sea ? COL.yellow : COL.concrete);
    for (i = 0; i < 4; i++) {
      var a = i / 4, b = (i + 1) / 4;
      rod(solid, x, base + 7 + (d[2] - 7) * a, z, x, base + 7 + (d[2] - 7) * b, z, 3.1 - 1.4 * a, 3.1 - 1.4 * b, 8, i === 2 ? COL.red : COL.white);
    }
    rod(solid, x - sn * 6, hub, z - cs * 6, x + sn * 4, hub, z + cs * 4, 2.6, 2.6, 8, COL.white);
    ball(lamps, x, hub + 4, z, 1.5, 0xffffff);
    cap(o, x, base, z, 3, x, hub, z, 2);
    o.hub = [x + sn * 5.5, hub, z + cs * 5.5]; o.blade = d[3]; o.phase = d[4];
    o.blades = [];
    for (i = 0; i < 3; i++) o.blades.push(cap(o, o.hub[0], hub, o.hub[2], 1.7, o.hub[0], hub + d[3] * 0.95, o.hub[2], 0.7));
    bound(o); o.r = Math.max(d[2] / 2 + d[3] * 0.75, d[3] + 45);
    if (sea) foam(x, z, 6, x);
  }

  function buildBalloon(d) {
    var o = obstacle('balloon', 'a hot-air balloon'), x = d[0], y = d[1], z = d[2];
    o.home = [x, y, z]; o.phase = x * 0.13;
    o.env = cap(o, x, y + 2, z, 18.5, x, y - 9, z, 12);
    o.basket = cap(o, x, y - 20, z, 1.6, x, y - 33, z, 2.6);
    o.rope = cap(o, x, 2, z, 0.4, x, y - 35, z, 0.4);
    rod(solid, x, -3, z, x, 2.2, z, 6.5, 5.6, 8, COL.orange);       // mooring buoy
    rod(solid, x, 2.2, z, x, 4.2, z, 2, 1, 6, COL.white);
    bound(o, 14);
  }

  function buildShip(d) {
    var o = obstacle('ship', 'a tall ship'), c = Math.cos(d[2]), s = Math.sin(d[2]);
    function P(across, y, along) { return [d[0] + across * c + along * s, y, d[1] - across * s + along * c]; }   // bow towards -along
    function R(a, b, ra, rb, n, hex) { rod(solid, a[0], a[1], a[2], b[0], b[1], b[2], ra, rb, n, hex); }
    var secs = [[-44, 0.6, 9.5], [-34, 5, 8], [-14, 7.4, 7], [14, 7.6, 7], [34, 6.4, 8.6], [40, 5.4, 9.4]], i, k;
    for (i = 0; i < secs.length - 1; i++) {
      var a = secs[i], b = secs[i + 1];
      for (k = -1; k <= 1; k += 2) {
        var lo0 = P(k * a[1] * 0.6, -1, a[0]), lo1 = P(k * b[1] * 0.6, -1, b[0]), mi0 = P(k * a[1] * 0.92, a[2] - 3.4, a[0]), mi1 = P(k * b[1] * 0.92, b[2] - 3.4, b[0]);
        var hi0 = P(k * a[1], a[2], a[0]), hi1 = P(k * b[1], b[2], b[0]);
        if (k > 0) { solid.quad(lo0, mi0, mi1, lo1, COL.hull); solid.quad(mi0, hi0, hi1, mi1, COL.white); }
        else { solid.quad(lo0, lo1, mi1, mi0, COL.hull); solid.quad(mi0, mi1, hi1, hi0, COL.white); }
      }
      solid.quad(P(-a[1], a[2] - 0.6, a[0]), P(-b[1], b[2] - 0.6, b[0]), P(b[1], b[2] - 0.6, b[0]), P(a[1], a[2] - 0.6, a[0]), 0xb98a58);
    }
    solid.quad(P(-3.2, -1, 40), P(3.2, -1, 40), P(5.4, 9.4, 40), P(-5.4, 9.4, 40), COL.wood);
    R(P(0, 8.5, -42), P(0, 15, -60), 0.9, 0.4, 5, COL.wood);
    var h0 = P(0, 2.5, -36), h1 = P(0, 2.5, 36); cap(o, h0[0], h0[1], h0[2], 4.6, h1[0], h1[1], h1[2], 6.4);
    var masts = [[-25, 56], [-1, 64], [23, 54]];
    for (i = 0; i < 3; i++) {
      var m = masts[i], f = P(0, 5, m[0]), t = P(0, m[1], m[0]);
      R(f, t, 1.1, 0.5, 6, COL.wood); cap(o, f[0], f[1], f[2], 1, t[0], t[1], t[2], 0.5);
      ball(lamps, t[0], t[1] + 1.2, t[2], 1.3, 0xffffff);
      var y = 15, w = 16;
      for (k = 0; k < 4; k++) {                           // square sails, billowing forward
        var sh = (m[1] - 18) / 4, w1 = w * 0.84, y1 = y + sh * 0.88, bl = 2.6;
        var A = P(-w, y, m[0] - 1), B = P(w, y, m[0] - 1), C = P(w1, y1, m[0] - 1), D = P(-w1, y1, m[0] - 1), E = P(0, (y + y1) / 2, m[0] - 1 - bl * 1.8);
        for (var side = 0; side < 2; side++) {            // both faces
          var q = side ? [A, D, C, B] : [A, B, C, D];
          for (var e = 0; e < 4; e++) solid.tri(q[e], q[(e + 1) % 4], E, k === 1 && i === 1 ? COL.red : COL.sail, side ? 0.9 : 1);
        }
        R(P(-w1 - 1, y1 + 0.4, m[0] - 0.6), P(w1 + 1, y1 + 0.4, m[0] - 0.6), 0.4, 0.4, 4, COL.wood);
        var l = P(-w1 + 2, (y + y1) / 2, m[0] - 2.4), r = P(w1 - 2, (y + y1) / 2, m[0] - 2.4);
        cap(o, l[0], l[1], l[2], 2.8, r[0], r[1], r[2], 2.8);
        y += sh; w = w1;
      }
    }
    bound(o);
  }

  function buildCrane(d) {
    var o = obstacle('crane', 'a crane'), x = d[0], z = d[1], h = d[2], L = d[3], i;
    box(solid, x, 1.5, z, 46, 7, 30, COL.dark); box(solid, x, 5.4, z, 44, 0.8, 28, COL.steel);
    box(solid, x - 16, 9, z, 8, 7, 14, COL.white); box(solid, x + 14, 8, z - 6, 10, 5, 6, COL.red); box(solid, x + 14, 8, z + 6, 10, 5, 6, 0x2f8fe8);
    lattice(o, x, 5, z, h - 5, 4.2, 3.2, 9, COL.yellow, COL.yellow);
    cap(o, x - 18, 1, z, 6, x + 18, 1, z, 6);
    // jib towards the course, counter-jib with its weights away from it
    var y = h, n = 8, tip = x + L, back = x - 26;
    for (i = -1; i <= 1; i += 2) rod(solid, back, y, z + i * 1.8, tip, y, z + i * 1.8, 0.6, 0.6, 4, COL.yellow);
    rod(solid, x, y + 5, z, tip, y + 1.5, z, 0.6, 0.6, 4, COL.yellow);
    for (i = 0; i < n; i++) {
      var a = x + L * i / n, b = x + L * (i + 0.5) / n, c = x + L * (i + 1) / n, t = y + 5 - 3.5 * (i + 0.5) / n;
      rod(solid, a, y, z + 1.8, b, t, z, 0.35, 0.35, 3, COL.yellow); rod(solid, b, t, z, c, y, z - 1.8, 0.35, 0.35, 3, COL.yellow);
    }
    rod(solid, x, y, z, x, y + 15, z, 1.6, 0.6, 4, COL.yellow);
    rod(solid, x, y + 15, z, x + L * 0.7, y + 3, z, 0.35, 0.35, 3, COL.dark); rod(solid, x, y + 15, z, back + 3, y, z, 0.35, 0.35, 3, COL.dark);
    box(solid, back + 4, y - 3, z, 7, 7, 5, COL.dark); box(solid, x + 4, y - 3, z + 3.4, 4, 4.5, 3.4, COL.white);
    for (i = 0; i < 3; i++) box(solid, tip - 2 - i * 8, y + 0.4, z, 4, 3.4, 5, i % 2 ? COL.white : COL.red);   // striped tip
    cap(o, back + 2, y, z, 2.2, tip - 1, y, z, 1.8); cap(o, x, y + 4, z, 1.6, x, y + 15, z, 0.6);
    // the load: a container on its hook
    var lx = x + L * 0.55, ly = y - 42;
    rod(solid, lx, y, z, lx, ly + 3, z, 0.45, 0.45, 4, COL.dark); box(solid, lx, ly, z, 6, 6, 15, COL.red); box(solid, lx, ly, z, 6.3, 1.6, 15.3, COL.white);
    cap(o, lx, y, z, 0.4, lx, ly + 3, z, 0.4); cap(o, lx, ly, z - 4.6, 2.8, lx, ly, z + 4.6, 2.8);
    ball(lamps, tip, y + 3.4, z, 1.7, 0xffffff); ball(lamps, x, y + 16.5, z, 1.7, 0xffffff); ball(lamps, back, y + 2.5, z, 1.4, 0xffffff);
    bound(o);
  }

  function buildMast(d) {
    var o = obstacle('mast', 'a radio mast'), g = heightAt(d[0], d[1]) - 1, h = d[2];
    lattice(o, d[0], g, d[1], h, 6, 1.4, 9, COL.red, COL.white);
    rod(solid, d[0], g + h, d[1], d[0], g + h + 12, d[1], 0.9, 0.5, 5, COL.red);
    cap(o, d[0], g + h, d[1], 0.9, d[0], g + h + 12, d[1], 0.5);
    for (var i = 0; i < 2; i++) {                         // dishes
      var y = g + h * (0.66 + i * 0.16), sx = i ? -1 : 1;
      rod(solid, d[0] + sx * 1.5, y, d[1] + 2.5, d[0] + sx * 2.4, y, d[1] + 4.6, 0.8, 2.6, 8, COL.white);
    }
    ball(lamps, d[0], g + h + 13, d[1], 1.8, 0xffffff); ball(lamps, d[0], g + h * 0.55, d[1] + 4.6, 1.5, 0xffffff);
    bound(o);
  }

  // A sagging wire with a bright ball every so often. Adds capsules to o.
  function wire(o, a, b, sag, n, hex, every, shift) {
    var px = a[0], py = a[1], pz = a[2];
    for (var i = 1; i <= n; i++) {
      var t = i / n, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t - 4 * sag * t * (1 - t), z = a[2] + (b[2] - a[2]) * t;
      rod(solid, px, py, pz, x, y, z, 0.42, 0.42, 3, hex);
      cap(o, px, py, pz, 0.5, x, y, z, 0.5);
      if (i < n && (i + shift) % every === 0) ball(lit, x, y, z, 2.5, (i + shift) % (every * 2) ? 0xfff6e8 : 0xff6a10);
      px = x; py = y; pz = z;
    }
  }

  function buildPowerLine(L) {
    var o = obstacle('powerline', 'the power lines'), cx = valley(L.z), ux = Math.cos(L.turn), uz = -Math.sin(L.turn), tops = [], i, k;
    var at = [-L.half - L.side, -L.half, L.half, L.half + L.side];
    for (i = 0; i < 4; i++) {
      var x = cx + ux * at[i], z = L.z + uz * at[i], g = heightAt(x, z), h = i === 1 || i === 2 ? L.pylon : L.sidePylon;
      lattice(o, x, g - 1.5, z, h + 1.5, 4, 1.4, 5, i % 2 ? COL.red : COL.orange, COL.white);
      rod(solid, x - uz * -8, g + h - 3, z - ux * 8, x + uz * -8, g + h - 3, z + ux * 8, 0.9, 0.9, 4, COL.orange);
      ball(lamps, x, g + h + 1.5, z, 1.6, 0xffffff);
      tops.push([x, g + h - 3, z]);
    }
    for (i = 0; i < 3; i++) {
      for (k = -1; k <= 1; k += 2) {                      // two wires, balls staggered between them
        var A = tops[i], B = tops[i + 1], ox = -uz * 7 * k, oz = ux * 7 * k;
        wire(o, [A[0] + ox, A[1], A[2] + oz], [B[0] + ox, B[1], B[2] + oz], i === 1 ? L.sag : 4, i === 1 ? 16 : 8, 0x5c646e, 2, k > 0 ? 0 : 1);
      }
    }
    bound(o);
  }

  function buildCableCar(C) {
    var o = obstacle('cablecar', 'the cable car line'), cx = valley(C.z), x0 = cx + C.d0, x1 = cx + C.d1, g = heightAt(x0, C.z), g1 = heightAt(x1, C.z);
    lattice(o, x0, g - 1.5, C.z, C.tower - g, 5, 2, 8, COL.red, COL.white);
    ball(lamps, x0, C.tower + 2.5, C.z, 1.8, 0xffffff);
    var y0 = C.tower - 2.5, y1 = g1 + 16;
    box(solid, x0, y0 + 1, C.z, 9, 2.2, 13, COL.steel);
    box(solid, x1 - 5, g1 + 6, C.z, 18, 26, 20, COL.white); box(solid, x1 - 5, g1 + 20, C.z, 21, 2.4, 23, COL.red);   // hilltop station
    cap(o, x1 - 5, g1 + 3, C.z, 8, x1 - 5, g1 + 12, C.z, 8);
    wire(o, [x0, y0, C.z - 5], [x1, y1, C.z - 5], C.sag, 14, 0x3d444d, 2, 0);
    wire(o, [x0, y0, C.z + 5], [x1, y1, C.z + 5], C.sag, 14, 0x3d444d, 2, 1);
    o.line = [x0, y0, x1, y1, C.sag]; o.cars = [];
    for (var i = 0; i < 2; i++) o.cars.push(cap(o, x0, y0 - 2, C.z + (i ? 5 : -5), 1, x0, y0 - 8, C.z + (i ? 5 : -5), 2.6));
    bound(o, 8);
  }

  // ---------------------------------------------------------------- moving parts: a pure function of the clock
  function setMat(mesh, i, sx, sy, sz, x, y, z) {         // scale and position only, straight into the instance buffer
    var a = mesh.instanceMatrix.array, o = i * 16;
    a[o] = sx; a[o + 5] = sy; a[o + 10] = sz; a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
  }
  function pose(T) {
    var i, k, o, nr = 0, nb = 0, sn = Math.sin(TURBINE_YAW), cs = Math.cos(TURBINE_YAW);
    for (i = 0; i < list.length; i++) {
      o = list[i];
      if (o.kind === 'turbine') {
        var ang = (o.phase + T * SPIN) % TWO_PI;
        for (k = 0; k < 3; k++) {
          var a = ang + k * TWO_PI / 3, b = o.blades[k], side = -Math.sin(a) * o.blade * 0.95;
          b.bx = o.hub[0] + side * cs; b.by = o.hub[1] + Math.cos(a) * o.blade * 0.95; b.bz = o.hub[2] - side * sn;
        }
        if (rotors) {                                     // turn about local z, then face the wind
          var m = rotors.instanceMatrix.array, q = nr * 16, c = Math.cos(ang) * o.blade, s = Math.sin(ang) * o.blade, d = o.blade;
          m[q] = c * cs; m[q + 1] = s; m[q + 2] = -c * sn;
          m[q + 4] = -s * cs; m[q + 5] = c; m[q + 6] = s * sn;
          m[q + 8] = sn * d; m[q + 9] = 0; m[q + 10] = cs * d;
          m[q + 12] = o.hub[0]; m[q + 13] = o.hub[1]; m[q + 14] = o.hub[2]; m[q + 15] = 1;
        }
        nr++;
      } else if (o.kind === 'balloon') {
        var x = o.home[0] + 9 * Math.sin(T * 0.23 + o.phase), y = o.home[1] + 4 * Math.sin(T * 0.41 + o.phase * 2), z = o.home[2] + 7 * Math.sin(T * 0.17 + o.phase * 3);
        o.x = x; o.y = y / 2; o.z = z;
        o.env.ax = o.env.bx = o.basket.ax = o.basket.bx = o.rope.bx = x;
        o.env.az = o.env.bz = o.basket.az = o.basket.bz = o.rope.bz = z;
        o.env.ay = y + 2; o.env.by = y - 9; o.basket.ay = y - 20; o.basket.by = y - 33; o.rope.by = y - 35;
        if (envelopes) {
          setMat(envelopes, nb, 1, 1, 1, x, y, z);
          var h = y - 35 - 2, e = tethers.instanceMatrix.array, w = nb * 16;   // unit tether along y, sheared to follow the drift
          setMat(tethers, nb, 1, h, 1, o.home[0], 2, o.home[2]);
          e[w + 4] = x - o.home[0]; e[w + 6] = z - o.home[2];
        }
        nb++;
      } else if (o.kind === 'cablecar') {
        for (k = 0; k < 2; k++) {
          var u = 0.5 + 0.42 * Math.sin(T * TWO_PI / CABLE.period), car = o.cars[k], L = o.line;
          if (k) u = 1 - u;                               // one goes up as the other comes down
          car.ax = car.bx = L[0] + (L[2] - L[0]) * u;
          car.ay = L[1] + (L[3] - L[1]) * u - 4 * L[4] * u * (1 - u) - 2; car.by = car.ay - 6;
          if (cars) setMat(cars, k, 1, 1, 1, car.ax, car.ay + 2, car.az);
        }
      }
    }
    if (rotors) { rotors.instanceMatrix.needsUpdate = true; envelopes.instanceMatrix.needsUpdate = true; tethers.instanceMatrix.needsUpdate = true; cars.instanceMatrix.needsUpdate = true; }
    if (lampMat) { var p = 0.5 + 0.5 * Math.sin(T * 4.2); p = p * p; lampMat.color.setRGB(0.55 + 0.45 * p, 0.08 + 0.3 * p, 0.05 + 0.25 * p); }
  }

  // ---------------------------------------------------------------- instanced shapes
  function rotorGeo() {                                   // blade length 1, turning about z
    var b = new Batch();
    for (var k = 0; k < 3; k++) {
      var a = k * TWO_PI / 3, c = Math.cos(a), s = Math.sin(a), st = [[0.02, 0.034, 0.018], [0.2, 0.052, 0.014], [0.7, 0.033, 0.008], [0.84, 0.028, 0.007], [1, 0.012, 0.004]];
      for (var i = 0; i < 4; i++) {
        var P = st[i], Q = st[i + 1], hex = i === 2 ? COL.red : COL.white, v = [], j;
        for (j = 0; j < 2; j++) {
          var S = j ? Q : P;
          v.push([[S[1], S[0], 0], [0, S[0], S[2]], [-S[1] * 0.6, S[0], 0], [0, S[0], -S[2]]].map(function (p) { return [p[0] * c - p[1] * s, p[0] * s + p[1] * c, p[2]]; }));
        }
        for (j = 0; j < 4; j++) { var n = (j + 1) % 4; b.quad(v[0][j], v[1][j], v[1][n], v[0][n], hex); }
      }
    }
    rod(b, 0, 0, -0.05, 0, 0, 0.07, 0.07, 0.02, 7, COL.red);
    return b.geometry();
  }
  // White panels take the instance colour, so each balloon gets its own look from one mesh.
  function envelopeGeo() {
    var b = new Batch(), n = 12, prof = [[2.6, -21], [10.5, -13.5], [17.6, -4], [20, 5], [17.4, 13.5], [10, 19], [0.01, 21]];
    for (var i = 0; i < n; i++) {
      var a0 = i / n * TWO_PI, a1 = (i + 1) / n * TWO_PI;
      for (var j = 0; j < prof.length - 1; j++) {
        var p = prof[j], q = prof[j + 1], hex = j === 2 ? 0xfff3d6 : 0xffffff, k = i % 2 ? 1 : 0.74;
        b.quad([p[0] * Math.cos(a0), p[1], p[0] * Math.sin(a0)], [q[0] * Math.cos(a0), q[1], q[0] * Math.sin(a0)],
          [q[0] * Math.cos(a1), q[1], q[0] * Math.sin(a1)], [p[0] * Math.cos(a1), p[1], p[0] * Math.sin(a1)], hex, k);
      }
    }
    box(b, 0, -33, 0, 5, 4, 5, 0x9a6a3a);
    for (i = 0; i < 4; i++) rod(b, i < 2 ? -2.2 : 2.2, -31, i % 2 ? -2.2 : 2.2, i < 2 ? -1.8 : 1.8, -21, i % 2 ? -1.8 : 1.8, 0.25, 0.25, 3, 0x3a3028);
    return b.geometry();
  }
  function tetherGeo() {                                  // unit rope with pennants, stretched to length
    var b = new Batch();
    for (var i = 0; i < 8; i++) {
      var y = i / 8;
      rod(b, 0, y, 0, 0, y + 0.125, 0, 0.45, 0.45, 4, i % 2 ? COL.white : COL.red);
      if (i > 0) { b.tri([0, y, 0], [0, y + 0.055, 0], [6, y + 0.03, 0], COL.orange); b.tri([0, y, 0], [6, y + 0.03, 0], [0, y + 0.055, 0], COL.orange); }
    }
    return b.geometry();
  }
  function carGeo() {
    var b = new Batch();
    rod(b, 0, 0, 0, 0, -5, 0, 0.35, 0.35, 4, COL.dark); box(b, 0, -8, 0, 7, 5.4, 4.6, COL.red); box(b, 0, -7.2, 0, 7.2, 2, 4.8, 0xbfe6fb); box(b, 0, -5.1, 0, 7.6, 0.7, 5.2, COL.white);
    return b.geometry();
  }
  function instanced(scene, geo, n) {
    var m = new THREE.InstancedMesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true }), n);
    m.frustumCulled = false;                              // the instances are spread along the course
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(m);
    return m;
  }

  // ---------------------------------------------------------------- public: init, reset, update
  function init(scene) {
    colA = new THREE.Color(); colB = new THREE.Color();
    list.length = 0; solid = new Batch(); lamps = new Batch(); lit = new Batch();
    var i;
    for (i = 0; i < STACKS.length; i++) buildStack(STACKS[i], i * 1.9 + 0.4);
    for (i = 0; i < ARCHES.length; i++) buildArch(ARCHES[i], i > 0);
    for (i = 0; i < BALLOONS.length; i++) buildBalloon(BALLOONS[i]);
    for (i = 0; i < TURBINES.length; i++) buildTurbine(TURBINES[i]);
    buildShip(SHIP); buildCrane(CRANE);
    for (i = 0; i < MASTS.length; i++) buildMast(MASTS[i]);
    buildPowerLine(LINE); buildCableCar(CABLE);

    scene.add(new THREE.Mesh(solid.geometry(), new THREE.MeshLambertMaterial({ vertexColors: true })));
    scene.add(new THREE.Mesh(lit.geometry(), new THREE.MeshBasicMaterial({ vertexColors: true })));
    lampMat = new THREE.MeshBasicMaterial({ color: 0xff3020, fog: false });
    scene.add(new THREE.Mesh(lamps.geometry(), lampMat));
    rotors = instanced(scene, rotorGeo(), TURBINES.length);
    envelopes = instanced(scene, envelopeGeo(), BALLOONS.length);
    tethers = instanced(scene, tetherGeo(), BALLOONS.length);
    cars = instanced(scene, carGeo(), 2);
    for (i = 0; i < BALLOONS.length; i++) { colB.setHex(BALLOONS[i][3]); envelopes.setColorAt(i, colB); }
    solid = lamps = lit = null;
    pose(lastT + offset);
  }
  function reset() { for (var i = 0; i < list.length; i++) { list[i].min = 1e9; list[i].done = false; } }
  function update(dt, t) { lastT = t; pose(t + offset); }

  // ---------------------------------------------------------------- collision
  // Gap between the segment p-q (radius r) and capsule c. Standard closest points of two segments.
  function gap(px, py, pz, qx, qy, qz, r, c) {
    var d1x = qx - px, d1y = qy - py, d1z = qz - pz, d2x = c.bx - c.ax, d2y = c.by - c.ay, d2z = c.bz - c.az;
    var rx = px - c.ax, ry = py - c.ay, rz = pz - c.az;
    var a = d1x * d1x + d1y * d1y + d1z * d1z, e = d2x * d2x + d2y * d2y + d2z * d2z, f = d2x * rx + d2y * ry + d2z * rz;
    var s = 0, t = 0;
    if (a < 1e-6) { t = e > 1e-6 ? f / e : 0; t = t < 0 ? 0 : t > 1 ? 1 : t; }
    else {
      var cc = d1x * rx + d1y * ry + d1z * rz;
      if (e < 1e-6) { s = -cc / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
      else {
        var b = d1x * d2x + d1y * d2y + d1z * d2z, den = a * e - b * b;
        if (den > 1e-6) { s = (b * f - cc * e) / den; s = s < 0 ? 0 : s > 1 ? 1 : s; }
        t = (b * s + f) / e;
        if (t < 0) { t = 0; s = -cc / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
        else if (t > 1) { t = 1; s = (b - cc) / a; s = s < 0 ? 0 : s > 1 ? 1 : s; }
      }
    }
    var x = rx + d1x * s - d2x * t, y = ry + d1y * s - d2y * t, z = rz + d1z * s - d2z * t;
    return Math.sqrt(x * x + y * y + z * z) - r - c.ra - (c.rb - c.ra) * t;
  }
  function measurePlane() {
    var m = BS.PlaneView && BS.PlaneView.getModelInfo ? BS.PlaneView.getModelInfo() : null;
    if (m) { plane.half = m.tipX * WING; plane.len = m.length / 2 * NOSE; plane.body = m.length * 0.06; }
  }

  // The plane is two sticks, wing and fuselage, carried from its previous position to the present one.
  function check(px, py, pz, s) {
    var mx = s.x - px, my = s.y - py, mz = s.z - pz, len = Math.sqrt(mx * mx + my * my + mz * mz), n = Math.max(1, Math.ceil(len / STEP));
    var nearest = null, ready = false, i, j, k;
    var wx = 0, wy = 0, wz = 0, fx = 0, fy = 0, fz = 0, reach = 0;
    for (i = 0; i < list.length; i++) {
      var o = list[i], dx = s.x - o.x, dy = s.y - o.y, dz = s.z - o.z, lim = o.r + 45 + len;
      if (dx * dx + dy * dy + dz * dz > lim * lim) {       // far away: score a close pass still owed, else forget it
        if (o.done || o.min >= o.near) o.min = 1e9; else if (!nearest) nearest = o;
        continue;
      }
      if (!ready) {                                       // attitude, worked out only when something is close
        ready = true; measurePlane();
        var cy = Math.cos(s.yaw), sy = Math.sin(s.yaw), cp = Math.cos(s.pitch), sp = Math.sin(s.pitch), cr = Math.cos(s.roll), sr = Math.sin(s.roll);
        fx = sy * cp; fy = sp; fz = -cy * cp;             // nose
        wx = cy * cr + sy * sp * sr; wy = -cp * sr; wz = sy * cr - cy * sp * sr;   // right wing, dropping as the plane rolls right
        reach = Math.max(plane.half, plane.len) + 40 + len;
      }
      var best = 1e9, last = 1e9;
      for (j = 0; j < o.parts.length; j++) {
        var c = o.parts[j], w = c.ra > c.rb ? c.ra : c.rb;
        if (gap(px, py, pz, s.x, s.y, s.z, 0, c) > reach - len) continue;
        for (k = 1; k <= n; k++) {
          var u = k / n, x = px + mx * u, y = py + my * u, z = pz + mz * u;
          var g = gap(x - wx * plane.half, y - wy * plane.half, z - wz * plane.half, x + wx * plane.half, y + wy * plane.half, z + wz * plane.half, 0.5, c);
          var h = gap(x - fx * plane.len, y - fy * plane.len, z - fz * plane.len, x + fx * plane.len, y + fy * plane.len, z + fz * plane.len, plane.body, c);
          if (h < g) g = h;
          if (g <= 0) { result.hit = true; result.near = false; result.why = o.why; return result; }
          if (g < best) best = g;
          if (k === n && g < last) last = g;
        }
      }
      if (best < o.min) o.min = best;
      else if (!o.done && o.min < o.near) { if (!nearest && last > o.min + 2.5) nearest = o; }   // past it, and it was close
      else if (last > o.near + 20) o.min = 1e9;                                               // well clear: the next pass starts fresh
    }
    if (nearest) { nearest.done = true; result.hit = false; result.near = true; result.why = ''; return result; }
    return null;
  }

  // Distance (m) from a point to the nearest obstacle, 200 if nothing is close. Used by the computer pilot.
  function clearance(x, y, z) {
    var best = 200;
    for (var i = 0; i < list.length; i++) {
      var o = list[i], dx = x - o.x, dy = y - o.y, dz = z - o.z, lim = o.r + best;
      if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
      for (var j = 0; j < o.parts.length; j++) { var g = gap(x, y, z, x, y, z, 0, o.parts[j]); if (g < best) best = g; }
    }
    return best;
  }

  // Like clearance, but allows for everywhere the moving parts can reach, so the answer never depends
  // on the clock. Used to place the rings, which must come out the same on every device.
  function room(x, y, z) {
    var best = 200, i, j, g, dy;
    for (i = 0; i < list.length; i++) {
      var o = list[i];
      if (o.kind === 'balloon') {                          // drifts about its home: treat it as a fat column
        dy = Math.max(0, y - (o.home[1] + 25));
        g = Math.hypot(x - o.home[0], dy, z - o.home[2]) - 33;
        if (g < best) best = g;
        continue;
      }
      if (o.kind === 'turbine') { g = Math.hypot(x - o.hub[0], y - o.hub[1], z - o.hub[2]) - o.blade - 2; if (g < best) best = g; }
      var dx = x - o.x, dz = z - o.z, lim = o.r + best + 12; dy = y - o.y;
      if (dx * dx + dy * dy + dz * dz > lim * lim) continue;
      for (j = 0; j < o.parts.length; j++) {
        var c = o.parts[j];
        if (o.blades && o.blades.indexOf(c) >= 0 || o.cars && o.cars.indexOf(c) >= 0) continue;
        g = gap(x, y, z, x, y, z, 0, c) - (o.cars ? 11 : 0);   // cable cars hang below the wire
        if (g < best) best = g;
      }
    }
    return best;
  }

  BS.Obstacles = {
    init: init, reset: reset, update: update, check: check, clearance: clearance, room: room, list: list,
    get clock() { return lastT + offset; },               // seconds; set it to put devices in step
    set clock(v) { if (v === v && isFinite(v)) offset = v - lastT; }
  };
})();
